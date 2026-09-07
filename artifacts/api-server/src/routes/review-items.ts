import { and, asc, desc, eq, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  GetReviewItemParams,
  GetReviewItemResponse,
  ListReviewItemsQueryParams,
  ListReviewItemsResponse,
} from "@workspace/api-zod";
import { db, reviewItemsTable } from "@workspace/db";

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

export default router;