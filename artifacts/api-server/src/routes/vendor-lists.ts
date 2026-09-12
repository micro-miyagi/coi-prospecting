import { Router, type IRouter } from "express";
import {
  ApproveVendorListBody,
  ApproveVendorListParams,
  ApproveVendorListResponse,
  GetVendorListHeadersParams,
  GetVendorListHeadersResponse,
  PrepareVendorListBody,
  PrepareVendorListParams,
  PrepareVendorListResponse,
  RejectVendorListBody,
  RejectVendorListParams,
  RejectVendorListResponse,
} from "@workspace/api-zod";
import {
  approveVendorList,
  enqueueVendorListPreparation,
  getVendorListHeaders,
  rejectVendorList,
  VendorListError,
} from "../lib/vendor-list-proposals";

const router: IRouter = Router();

function decisionError(error: unknown) {
  return error instanceof VendorListError
    ? error
    : new VendorListError("Vendor List operation failed.", 409);
}

router.get(
  "/deliveries/:deliveryId/source-files/:id/vendor-list",
  async (req, res): Promise<void> => {
    const params = GetVendorListHeadersParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Valid Source File IDs are required." });
      return;
    }
    try {
      res.json(
        GetVendorListHeadersResponse.parse(
          await getVendorListHeaders(params.data.deliveryId, params.data.id),
        ),
      );
    } catch (error) {
      const handled = decisionError(error);
      res.status(handled.status).json({ error: handled.message });
    }
  },
);

router.post(
  "/deliveries/:deliveryId/source-files/:id/vendor-list",
  async (req, res): Promise<void> => {
    const params = PrepareVendorListParams.safeParse(req.params);
    const body = PrepareVendorListBody.safeParse(req.body);
    if (!params.success || !body.success || body.data.confirmed !== true) {
      res.status(400).json({ error: "Valid confirmation is required." });
      return;
    }
    const hasNameColumn = body.data.vendorNameColumn !== undefined;
    const hasNumberColumn = body.data.vendorNumberColumn !== undefined;
    if (!hasNameColumn && hasNumberColumn) {
      res.status(400).json({
        error:
          "A vendor number column cannot be selected without a vendor name column.",
      });
      return;
    }
    try {
      const job = await enqueueVendorListPreparation(
        params.data.deliveryId,
        params.data.id,
        hasNameColumn
          ? {
              vendorNameColumn: body.data.vendorNameColumn!,
              ...(hasNumberColumn
                ? { vendorNumberColumn: body.data.vendorNumberColumn! }
                : {}),
            }
          : undefined,
      );
      res.json(
        PrepareVendorListResponse.parse({
          jobId: job.id,
          sourceFileId: params.data.id,
          status: job.status,
        }),
      );
    } catch (error) {
      const handled = decisionError(error);
      res.status(handled.status).json({ error: handled.message });
    }
  },
);

router.post(
  "/review-items/:id/vendor-list/approve",
  async (req, res): Promise<void> => {
    const params = ApproveVendorListParams.safeParse(req.params);
    const body = ApproveVendorListBody.safeParse(req.body);
    if (!params.success || !body.success || body.data.confirmed !== true) {
      res.status(400).json({ error: "Valid confirmation is required." });
      return;
    }
    const selectionValues = [
      body.data.sourceFileId,
      body.data.nameColumn,
      body.data.numberColumn,
    ];
    if (
      selectionValues.some((value) => value !== undefined) &&
      selectionValues.some((value) => value === undefined)
    ) {
      res.status(400).json({
        error: "Source file, name column, and number column must be selected together.",
      });
      return;
    }
    try {
      res.json(
        ApproveVendorListResponse.parse(
          await approveVendorList(
            params.data.id,
            body.data.notes,
            body.data.sourceFileId !== undefined &&
              body.data.nameColumn !== undefined &&
              body.data.numberColumn !== undefined
              ? {
                  sourceFileId: body.data.sourceFileId,
                  worksheet: body.data.worksheet,
                  nameColumn: body.data.nameColumn,
                  numberColumn: body.data.numberColumn,
                }
              : undefined,
          ),
        ),
      );
    } catch (error) {
      const handled = decisionError(error);
      res.status(handled.status).json({ error: handled.message });
    }
  },
);

router.post(
  "/review-items/:id/vendor-list/reject",
  async (req, res): Promise<void> => {
    const params = RejectVendorListParams.safeParse(req.params);
    const body = RejectVendorListBody.safeParse(req.body);
    if (!params.success || !body.success || body.data.confirmed !== true) {
      res.status(400).json({ error: "Valid confirmation is required." });
      return;
    }
    try {
      res.json(
        RejectVendorListResponse.parse(
          await rejectVendorList(params.data.id, body.data.notes),
        ),
      );
    } catch (error) {
      const handled = decisionError(error);
      res.status(handled.status).json({ error: handled.message });
    }
  },
);

export default router;