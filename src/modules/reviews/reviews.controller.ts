import type { Request, Response } from 'express';
import { currentUser, requestContext } from '../../middleware/auth.ts';
import { routeParam } from '../../utils/async-handler.ts';
import { created, noContent, ok, paginated } from '../../utils/response.ts';
import type {
  AdminReviewsQuery,
  CreateReviewBody,
  ModerateReviewBody,
  ProductReviewsQuery,
  ReplyReviewBody,
  UpdateReviewBody,
} from './reviews.schema.ts';
import * as service from './reviews.service.ts';

const id = (req: Request) => routeParam(req, 'id');

export async function forProduct(req: Request, res: Response) {
  const { items, meta, summary } = await service.productReviews(
    routeParam(req, 'slug'),
    req.query as unknown as ProductReviewsQuery,
  );
  return res.json({ success: true, data: { summary, items }, meta });
}

export async function create(req: Request, res: Response) {
  return created(
    res,
    await service.createReview(currentUser(req).id, req.body as CreateReviewBody),
  );
}

export async function mine(req: Request, res: Response) {
  return ok(res, await service.myReviews(currentUser(req).id));
}

export async function updateMine(req: Request, res: Response) {
  return ok(
    res,
    await service.updateMyReview(currentUser(req).id, id(req), req.body as UpdateReviewBody),
  );
}

export async function deleteMine(req: Request, res: Response) {
  await service.deleteMyReview(currentUser(req).id, id(req));
  return noContent(res);
}

export async function adminList(req: Request, res: Response) {
  const { items, meta } = await service.adminListReviews(req.query as unknown as AdminReviewsQuery);
  return paginated(res, items, meta);
}

export async function adminCounts(_req: Request, res: Response) {
  return ok(res, await service.reviewCounts());
}

export async function adminGet(req: Request, res: Response) {
  return ok(res, await service.adminGetReview(id(req)));
}

export async function moderate(req: Request, res: Response) {
  return ok(
    res,
    await service.moderateReview(id(req), req.body as ModerateReviewBody, requestContext(req)),
  );
}

export async function reply(req: Request, res: Response) {
  return ok(
    res,
    await service.replyToReview(id(req), req.body as ReplyReviewBody, requestContext(req)),
  );
}

export async function adminDelete(req: Request, res: Response) {
  await service.adminDeleteReview(id(req), requestContext(req));
  return noContent(res);
}
