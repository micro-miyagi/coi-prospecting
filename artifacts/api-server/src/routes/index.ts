import { Router, type IRouter } from "express";
import healthRouter from "./health";
import publicEntitiesRouter from "./public-entities";
import recordsRequestsRouter from "./records-requests";
import deliveriesRouter from "./deliveries";
import sourceFilesRouter from "./source-files";
import storageRouter from "./storage";
import gmailRepliesRouter from "./gmail-replies";
import returnedBusinessRecordsRouter from "./returned-business-records";
import coiRecordsRouter from "./coi-records";

const router: IRouter = Router();

router.use(healthRouter);
router.use(publicEntitiesRouter);
router.use(recordsRequestsRouter);
router.use(deliveriesRouter);
router.use(sourceFilesRouter);
router.use(storageRouter);
router.use(gmailRepliesRouter);
router.use(returnedBusinessRecordsRouter);
router.use(coiRecordsRouter);

export default router;
