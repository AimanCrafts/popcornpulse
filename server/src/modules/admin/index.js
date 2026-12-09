import { Router } from 'express';
import { requireRole } from '../../middleware/auth.js';
import catalog from './catalog.js';
import operations from './operations.js';

// Every admin route requires at least the staff role; individual routes tighten to admin.
const router = Router();
router.use(requireRole('staff'));
router.use(operations);
router.use(catalog);

export default router;
