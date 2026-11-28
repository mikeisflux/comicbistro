import { Router } from 'express';
import { readDivinityConfig } from '../lib/payments/divinity/client.js';
import { getCaptchaConfig } from '../lib/recaptcha.js';

const router = Router();

/**
 * Whether the order page can take a card. Every credential stays server-side;
 * the checkout itself is served by the payment service.
 */
router.get('/payments', async (_req, res) => {
  const cfg = await readDivinityConfig();
  res.json({ enabled: Boolean(cfg.apiKey) });
});

/** The public half of reCAPTCHA: the site key the browser needs (blank = off). */
router.get('/captcha', async (_req, res) => {
  const cfg = await getCaptchaConfig();
  res.json({ siteKey: cfg.enabled ? cfg.siteKey : '' });
});

export default router;
