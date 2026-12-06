/**
 * Rasterised previews of stored files — see lib/pdf-preview.ts for why the
 * site never embeds a PDF in the browser directly.
 *
 *   GET /api/previews/:mediaId/info            what can be shown, page count
 *   GET /api/previews/:mediaId/page/:n         PNG of page n
 *
 * Who may look: staff/admin sessions, and the publisher or shop that may
 * open the file (lib/pod/file-access.ts), so a preview never shows more
 * than a download would.
 */
import { Router, type Request } from 'express';
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';
import { previewInfo, previewPage } from '../lib/pdf-preview.js';

const router = Router();

// Staff may preview files of the demo sandbox too; everyone else only ever sees real ones.
router.use(async (req, _res, next) => {
  const role = req.session?.role;
  if (role !== 'ADMIN' && role !== 'STAFF') return next();
  const { runAcrossWorlds } = await import('../lib/demo-context.js');
  runAcrossWorlds(() => next());
});

async function allowed(req: Request, mediaId: string): Promise<boolean> {
  const role = req.session?.role;
  if (role === 'ADMIN' || role === 'STAFF') return true;
  // Publishers and shops may preview the Distribution files they may open.
  const media = await prisma.mediaFile.findUnique({ where: { id: mediaId }, select: { tags: true, partnerId: true, mimeType: true } });
  if (!media) return false;
  const { podFileAccess } = await import('../lib/pod/file-access.js');
  const verdict = await podFileAccess(media, req.session);
  return verdict === 'public' || verdict === 'allow';
}

/**
 * The order page's option summary only knows a file's URL. Resolve it to the
 * MediaFile so the same preview can open from there. The storage filename is
 * unique and is always the URL's last path segment, whatever the backend.
 */
router.get('/lookup', async (req, res) => {
  const role = req.session?.role;
  if (role !== 'ADMIN' && role !== 'STAFF') throw new HttpError(403, 'Staff only');
  const url = String(req.query.url ?? '');
  if (!url) throw new HttpError(400, 'url is required');
  const filename = decodeURIComponent(url.split('?')[0]!.split('/').pop() ?? '');
  const media =
    (filename ? await prisma.mediaFile.findUnique({ where: { filename }, select: { id: true, url: true, originalName: true, mimeType: true } }) : null)
    ?? (await prisma.mediaFile.findFirst({ where: { url }, select: { id: true, url: true, originalName: true, mimeType: true } }));
  if (!media) throw new HttpError(404, 'No stored file matches that link');
  res.json({ media });
});

router.get('/:mediaId/info', async (req, res) => {
  const id = String(req.params.mediaId);
  if (!(await allowed(req, id))) throw new HttpError(403, 'Not allowed to view this file');
  res.json(await previewInfo(id));
});

router.get('/:mediaId/page/:n', async (req, res) => {
  const id = String(req.params.mediaId);
  if (!(await allowed(req, id))) throw new HttpError(403, 'Not allowed to view this file');
  const file = await previewPage(id, Number(req.params.n));
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.type('png');
  res.sendFile(file);
});

export default router;
