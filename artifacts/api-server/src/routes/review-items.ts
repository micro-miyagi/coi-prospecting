import { and, asc, desc, eq, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  GetReviewItemParams,
  GetReviewItemResponse,
  ListReviewItemsQueryParams,
  ListReviewItemsResponse,
  RecoverStageTwoReviewBody,
  RecoverStageTwoReviewParams,
  RecoverStageTwoReviewResponse,
  ApproveCoiExtractionReviewBody,
  ApproveCoiExtractionReviewParams,
  ApproveCoiExtractionReviewResponse,
  RejectCoiExtractionReviewBody,
  RejectCoiExtractionReviewParams,
  RejectCoiExtractionReviewResponse,
  RecheckCoiExtractionMatchingBody,
  RecheckCoiExtractionMatchingParams,
  RecheckCoiExtractionMatchingResponse,
} from "@workspace/api-zod";
import { db, reviewItemsTable } from "@workspace/db";
import { recoverStageTwoReview } from "../lib/stage-two-records-requests";
import {
  approveCoiExtractionReview,
  CoiExtractionReviewError,
  CoiExtractionSchema,
  recheckCoiExtractionReview,
  rejectCoiExtractionReview,
} from "../lib/coi-extraction";

const router: IRouter = Router();
const hiddenGmailReplyFields = new Set([
  "gmailMessageId",
  "gmailThreadId",
  "matchedRequestIds",
  "matchReasons",
  "requiresExplicitRequestSelection",
]);

function responseReviewItem(
  reviewItem: typeof reviewItemsTable.$inferSelect,
) {
  if (
    ![
      "stage-one-gmail-reply",
      "stage-one-gmail-intake-problem",
    ].includes(reviewItem.reviewType) ||
    !reviewItem.proposedData
  ) {
    return reviewItem;
  }
  const proposedData = Object.fromEntries(
    Object.entries(reviewItem.proposedData).filter(
      ([key]) => !hiddenGmailReplyFields.has(key),
    ),
  );
  return {
    ...reviewItem,
    idempotencyKey: `redacted:${reviewItem.id}`,
    proposedData,
  };
}

router.get("/review-items", async (req, res): Promise<void> => {
  const params = ListReviewItemsQueryParams.safeParse(req.query);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const reviewItems = await db
    .select()
    .from(reviewItemsTable)
    .where(
      and(
        params.data.status
          ? eq(reviewItemsTable.status, params.data.status)
          : undefined,
        params.data.reviewType
          ? eq(reviewItemsTable.reviewType, params.data.reviewType.trim())
          : undefined,
      ),
    )
    .orderBy(
      asc(
        sql`CASE WHEN ${reviewItemsTable.status} = 'Open' THEN 0 ELSE 1 END`,
      ),
      desc(reviewItemsTable.createdAt),
    );

  res.json(ListReviewItemsResponse.parse(reviewItems.map(responseReviewItem)));
});

router.get("/review-items/:id", async (req, res): Promise<void> => {
  const params = GetReviewItemParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }

  const [reviewItem] = await db
    .select()
    .from(reviewItemsTable)
    .where(eq(reviewItemsTable.id, params.data.id));

  if (!reviewItem) {
    res.status(404).json({ error: "Review item not found" });
    return;
  }

  res.json(GetReviewItemResponse.parse(responseReviewItem(reviewItem)));
});

router.post("/review-items/:id/stage-two/recover", async (req, res): Promise<void> => {
  const params = RecoverStageTwoReviewParams.safeParse(req.params);
  const body = RecoverStageTwoReviewBody.safeParse(req.body);
  if (!params.success || !body.success || body.data.confirmed !== true) {
    res.status(400).json({ error: !params.success ? params.error.message : !body.success ? body.error.message : "confirmed must be true" });
    return;
  }
  const result = await recoverStageTwoReview(params.data.id);
  if (!result.review) {
    res.status(result.status).json({ error: result.reason });
    return;
  }
  if (result.reason) {
    res.status(result.status).json({ error: result.reason });
    return;
  }
  res.json(RecoverStageTwoReviewResponse.parse(responseReviewItem(result.review)));
});

function coiDecisionError(error: unknown) {
  return error instanceof CoiExtractionReviewError
    ? error
    : new CoiExtractionReviewError("COI extraction decision could not be saved.");
}

router.post("/review-items/:id/coi-extraction/approve", async (req, res): Promise<void> => {
  const params = ApproveCoiExtractionReviewParams.safeParse(req.params);
  const body = ApproveCoiExtractionReviewBody.safeParse(req.body);
  if (!params.success || !body.success || body.data.confirmed !== true) {
    res.status(400).json({ error: !params.success ? params.error.message : !body.success ? body.error.message : "confirmed must be true" });
    return;
  }
  try {
    res.json(ApproveCoiExtractionReviewResponse.parse(await approveCoiExtractionReview(
      params.data.id,
      {
        returnedBusinessRecordId: body.data.returnedBusinessRecordId,
        correctedExtraction: CoiExtractionSchema.parse(body.data.correctedExtraction),
        resolvedUncertainties: body.data.resolvedUncertainties,
        notes: body.data.notes,
      },
    )));
  } catch (error) {
    const handled = coiDecisionError(error);
    res.status(handled.status).json({ error: handled.message });
  }
});

router.post("/review-items/:id/coi-extraction/reject", async (req, res): Promise<void> => {
  const params = RejectCoiExtractionReviewParams.safeParse(req.params);
  const body = RejectCoiExtractionReviewBody.safeParse(req.body);
  if (!params.success || !body.success || body.data.confirmed !== true) {
    res.status(400).json({ error: !params.success ? params.error.message : !body.success ? body.error.message : "confirmed must be true" });
    return;
  }
  try {
    res.json(RejectCoiExtractionReviewResponse.parse(await rejectCoiExtractionReview(params.data.id, body.data.notes)));
  } catch (error) {
    const handled = coiDecisionError(error);
    res.status(handled.status).json({ error: handled.message });
  }
});

router.post("/review-items/:id/coi-extraction/recheck-matching", async (req, res): Promise<void> => {
  const params = RecheckCoiExtractionMatchingParams.safeParse(req.params);
  const body = RecheckCoiExtractionMatchingBody.safeParse(req.body);
  if (!params.success || !body.success || body.data.confirmed !== true) {
    res.status(400).json({ error: !params.success ? params.error.message : !body.success ? body.error.message : "confirmed must be true" });
    return;
  }
  try {
    const result = await recheckCoiExtractionReview(params.data.id);
    res.json(RecheckCoiExtractionMatchingResponse.parse(responseReviewItem(result)));
  } catch (error) {
    const handled = coiDecisionError(error);
    res.status(handled.status).json({ error: handled.message });
  }
});

export default router;