import { Router, type IRouter } from "express";
import healthRouter from "./health";
import publicEntitiesRouter from "./public-entities";

const router: IRouter = Router();

router.use(healthRouter);
router.use(publicEntitiesRouter);

export default router;
