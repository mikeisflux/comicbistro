import { Router } from 'express';
import { getPaypalConfig, getSetting } from '../lib/settings.js';

const router = Router();

/**
 * Exposes the public pieces of the payment config to the storefront.
 * The client secret and webhook ID stay server-side.
 */
router.get('/paypal', async (_req, res) => {
  const cfg = await getPaypalConfig();
  res.json({
    clientId: cfg.clientId,
    environment: cfg.environment,
    enableCard: cfg.enableCard,
    enableButton: cfg.enableButton,
  });
});

/**
 * Storefront config for the Shipping Supplies (Comic Armor) landing page.
 * The hero video lives in Settings so it can be swapped without a deploy.
 */
const COMIC_ARMOR_VIDEO = 'https://www.youtube.com/watch?v=m5qpEu0waaU';

export default router;
