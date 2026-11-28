import { Router } from 'express';
import { readDivinityConfig } from '../lib/payments/divinity/client.js';

const router = Router();

/**
 * Whether the order page can take a card. Every credential stays server-side;
 * the checkout itself is served by the payment service.
 */
router.get('/payments', async (_req, res) => {
  const cfg = await readDivinityConfig();
  res.json({ enabled: Boolean(cfg.apiKey) });
});

export default router;
