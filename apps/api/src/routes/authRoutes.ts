import { Router } from 'express';
import { loginSchema, signupSchema } from '@krikbuzz/shared';
import * as authService from '../services/authService';
import { asyncHandler } from '../utils/errors';

export function createAuthRouter(): Router {
  const router = Router();

  router.post(
    '/signup',
    asyncHandler(async (req, res) => {
      const parsed = signupSchema.parse(req.body);
      const result = await authService.signupFan(parsed);
      res.status(201).json(result);
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const parsed = loginSchema.parse(req.body);
      const result = await authService.loginUser(parsed);
      res.status(200).json(result);
    })
  );

  return router;
}
