import { Router, type IRouter } from "express";
import {
  ApproveVendorListBody,
  ApproveVendorListParams,
  ApproveVendorListResponse,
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
  rejectVendorList,
  VendorListError,
} from "../lib/vendor-list-proposals";

const router: IRouter = Router();

function decisionError(error: unknown) {
  return error instanceof VendorListError
    ? error
    : new VendorListError("Vendor List operation failed.", 409);
}

router.post(
  "/deliveries/:deliveryId/source-files/:id/vendor-list",
  async (req, res): Promise<void> => {
    const params = PrepareVendorListParams.safeParse(req.params);
    const body = PrepareVendorListBody.safeParse(req.body);
    if (!params.success || !body.success || body.data.confirmed !== true) {
      res.status(400).json({ error: "Valid confirmation is required." });
      return;
    }
    try {
      const job = await enqueueVendorListPreparation(
        params.data.deliveryId,
        params.data.id,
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
    try {
      res.json(
        ApproveVendorListResponse.parse(
          await approveVendorList(params.data.id, body.data.notes),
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