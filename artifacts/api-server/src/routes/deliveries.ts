import { asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  CreateDeliveryBody,
  CreateDeliveryParams,
  CreateDeliveryResponse,
  GetDeliveryParams,
  GetDeliveryResponse,
  ListDeliveriesParams,
  ListDeliveriesResponse,
  UpdateDeliveryBody,
  UpdateDeliveryParams,
  UpdateDeliveryResponse,
} from "@workspace/api-zod";
import {
  db,
  deliveriesTable,
  recordsRequestsTable,
} from "@workspace/db";

const router: IRouter = Router();

const deliverySelection = {
  id: deliveriesTable.id,
  recordsRequestId: deliveriesTable.recordsRequestId,
  dateReceived: deliveriesTable.dateReceived,
  deliveryType: deliveriesTable.deliveryType,
  deliveryMethod: deliveriesTable.deliveryMethod,
  senderName: deliveriesTable.senderName,
  senderEmail: deliveriesTable.senderEmail,
  messageSubject: deliveriesTable.messageSubject,
  externalReferenceNumber: deliveriesTable.externalReferenceNumber,
  shortSummary: deliveriesTable.shortSummary,
  notes: deliveriesTable.notes,
  gmailMessageId: deliveriesTable.gmailMessageId,
  gmailThreadId: deliveriesTable.gmailThreadId,
  createdAt: deliveriesTable.createdAt,
  updatedAt: deliveriesTable.updatedAt,
  recordsRequest: {
    id: recordsRequestsTable.id,
    shortTitle: recordsRequestsTable.shortTitle,
    state: recordsRequestsTable.state,
  },
};

function permanentId(): string {
  return `DLV-${randomUUID().toUpperCase()}`;
}

function normalizeOptional(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) {
    return value;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

async function findDelivery(id: string) {
  const [delivery] = await db
    .select(deliverySelection)
    .from(deliveriesTable)
    .innerJoin(
      recordsRequestsTable,
      eq(deliveriesTable.recordsRequestId, recordsRequestsTable.id),
    )
    .where(eq(deliveriesTable.id, id));

  return delivery;
}

router.get(
  "/records-requests/:requestId/deliveries",
  async (req, res): Promise<void> => {
    const params = ListDeliveriesParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const [request] = await db
      .select({ id: recordsRequestsTable.id })
      .from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, params.data.requestId));

    if (!request) {
      res.status(404).json({ error: "Records request not found" });
      return;
    }

    const deliveries = await db
      .select(deliverySelection)
      .from(deliveriesTable)
      .innerJoin(
        recordsRequestsTable,
        eq(deliveriesTable.recordsRequestId, recordsRequestsTable.id),
      )
      .where(eq(deliveriesTable.recordsRequestId, params.data.requestId))
      .orderBy(asc(deliveriesTable.dateReceived), asc(deliveriesTable.createdAt));

    res.json(ListDeliveriesResponse.parse(deliveries));
  },
);

router.post(
  "/records-requests/:requestId/deliveries",
  async (req, res): Promise<void> => {
    const params = CreateDeliveryParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }

    const parsed = CreateDeliveryBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.message });
      return;
    }

    const [request] = await db
      .select({ id: recordsRequestsTable.id })
      .from(recordsRequestsTable)
      .where(eq(recordsRequestsTable.id, params.data.requestId));

    if (!request) {
      res.status(404).json({ error: "Records request not found" });
      return;
    }

    const [created] = await db
      .insert(deliveriesTable)
      .values({
        id: permanentId(),
        recordsRequestId: params.data.requestId,
        dateReceived: parsed.data.dateReceived,
        deliveryType: parsed.data.deliveryType,
        deliveryMethod: parsed.data.deliveryMethod,
        senderName: normalizeOptional(parsed.data.senderName),
        senderEmail: normalizeOptional(parsed.data.senderEmail),
        messageSubject: normalizeOptional(parsed.data.messageSubject),
        externalReferenceNumber: normalizeOptional(
          parsed.data.externalReferenceNumber,
        ),
        shortSummary: parsed.data.shortSummary.trim(),
        notes: normalizeOptional(parsed.data.notes),
      })
      .returning({ id: deliveriesTable.id });

    const delivery = await findDelivery(created.id);
    res.status(201).json(CreateDeliveryResponse.parse(delivery));
  },
);

router.get("/deliveries/:id", async (req, res): Promise<void> => {
  const params = GetDeliveryParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const delivery = await findDelivery(params.data.id);
  if (!delivery) {
    res.status(404).json({ error: "Delivery not found" });
    return;
  }

  res.json(GetDeliveryResponse.parse(delivery));
});

router.patch("/deliveries/:id", async (req, res): Promise<void> => {
  const params = UpdateDeliveryParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const parsed = UpdateDeliveryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({ error: "At least one field is required" });
    return;
  }

  const changes = {
    ...(parsed.data.dateReceived !== undefined
      ? { dateReceived: parsed.data.dateReceived }
      : {}),
    ...(parsed.data.deliveryType !== undefined
      ? { deliveryType: parsed.data.deliveryType }
      : {}),
    ...(parsed.data.deliveryMethod !== undefined
      ? { deliveryMethod: parsed.data.deliveryMethod }
      : {}),
    ...(parsed.data.senderName !== undefined
      ? { senderName: normalizeOptional(parsed.data.senderName) }
      : {}),
    ...(parsed.data.senderEmail !== undefined
      ? { senderEmail: normalizeOptional(parsed.data.senderEmail) }
      : {}),
    ...(parsed.data.messageSubject !== undefined
      ? { messageSubject: normalizeOptional(parsed.data.messageSubject) }
      : {}),
    ...(parsed.data.externalReferenceNumber !== undefined
      ? {
          externalReferenceNumber: normalizeOptional(
            parsed.data.externalReferenceNumber,
          ),
        }
      : {}),
    ...(parsed.data.shortSummary !== undefined
      ? { shortSummary: parsed.data.shortSummary.trim() }
      : {}),
    ...(parsed.data.notes !== undefined
      ? { notes: normalizeOptional(parsed.data.notes) }
      : {}),
  };

  const [updated] = await db
    .update(deliveriesTable)
    .set(changes)
    .where(eq(deliveriesTable.id, params.data.id))
    .returning({ id: deliveriesTable.id });

  if (!updated) {
    res.status(404).json({ error: "Delivery not found" });
    return;
  }

  const delivery = await findDelivery(updated.id);
  res.json(UpdateDeliveryResponse.parse(delivery));
});

export default router;