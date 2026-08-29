import { Router, type IRouter } from "express";
import healthRouter from "./health";
import publicEntitiesRouter from "./public-entities";
import recordsRequestsRouter from "./records-requests";
import deliveriesRouter from "./deliveries";
import sourceFilesRouter from "./source-files";
import storageRouter from "./storage";

const router: IRouter = Router();

router.use(healthRouter);
router.use(publicEntitiesRouter);
router.use(recordsRequestsRouter);
router.use(deliveriesRouter);
router.use(sourceFilesRouter);
router.use(storageRouter);

export default router;
