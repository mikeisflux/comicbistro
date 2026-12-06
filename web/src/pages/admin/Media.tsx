import { useEffect, useState, useRef } from 'react';
import { api } from '../../api/client';
import { PdfPreview, FilePreviewModal } from '../../components/PdfPreview';
import { downloadHref } from '../../lib/files';
import { Help } from '../../components/Tips';
import { useToast, useConfirm, usePrompt, errorMessage } from '../../components/admin/ui';

interface MediaFile {
  id: string;
  originalName: string;
  mimeType: string;
  size: number;
  url: string;
  folder: string;
  tags: string[];
  altText?: string | null;
  width?: number | null;
  height?: number | null;
  createdAt: string;
}

interface Stats {
  totalFiles: number;
  totalSize: number;
  images: number;
  videos: number;
  documents: number;
}

function humanSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function AdminMedia() {
  const toast = useToast(); const confirm = useConfirm(); const prompt = usePrompt();
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [folders, setFolders] = useState<{ name: string; count: number }[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [folder, setFolder] = useState<string>('');
  const [kind, setKind] = useState<string>('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<MediaFile | null>(null);
  const [previewing, setPreviewing] = useState<MediaFile | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const params = new URLSearchParams();
    if (folder) params.set('folder', folder);
    if (kind) params.set('kind', kind);
    if (q) params.set('q', q);
    const [f, fo, s] = await Promise.all([
      api.get<{ items: MediaFile[] }>(`/admin/media?${params}`),
      api.get<{ folders: { name: string; count: number }[] }>('/admin/media/folders'),
      api.get<Stats>('/admin/media/stats'),
    ]);
    setFiles(f.items);
    setFolders(fo.folders);
    setStats(s);
    setSelected(new Set());
    setLoaded(true);
  };

  useEffect(() => { void load(); }, [folder, kind]);

  const upload = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const fd = new FormData();
    for (const f of Array.from(list)) fd.append('files', f);
    if (folder) fd.append('folder', folder);
    setUploading(true);
    try {
      const res = await fetch('/api/admin/media/upload', { method: 'POST', body: fd, credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Upload failed' }));
        toast.error(err.error ?? 'Upload failed');
      } else {
        void load();
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const toggleSelect = (id: string) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setSelected(n);
  };

  const deleteSelected = async () => {
    if (selected.size === 0) return;
    if (!(await confirm({ title: `Delete ${selected.size} file(s)?`, body: `This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    await api.post('/admin/media/bulk-delete', { ids: [...selected] });
    void load();
  };

  const moveSelected = async () => {
    if (selected.size === 0) return;
    const target = await prompt({ title: 'Move to folder', label: 'Folder', placeholder: '/products', defaultValue: folder || '/', body: folders.length ? `Existing: ${folders.map((f) => f.name).join(', ')}` : undefined });
    if (!target) return;
    await api.post('/admin/media/move', { ids: [...selected], folder: target });
    void load();
  };

  const newFolder = async () => {
    const name = (await prompt({ title: 'Folder path (e.g. "/products")' }));
    if (!name) return;
    // Folders are virtual — they appear once at least one file is moved/uploaded to them.
    setFolder(name);
    toast.info(`Upload or move files into "${name}" to create it.`);
  };

  const scan = async () => {
    if (!(await confirm({ title: 'Scan the uploads directory for untracked files?' }))) return;
    const r = await api.post<{ imported: number; scanned: any }>('/admin/media/scan');
    toast.success(`Imported ${r.imported} file(s) from disk.`);
    void load();
  };

  return (
    <div>
      <div className="spread" style={{ marginBottom: '1rem' }}>
        <h1 style={{ margin: 0 }}>Media Library</h1>
        <div className="row">
          <button className="btn secondary" onClick={scan} data-tip="Looks in the media folder on the server for files the library does not list yet and adds them.">Scan disk</button>
          <button className="btn secondary" onClick={newFolder} data-tip="Name a folder. It appears once a file is uploaded or moved into it.">New folder</button>
          <button className="btn" onClick={() => fileInputRef.current?.click()} disabled={uploading} data-tip="Add files from your computer. They go into the folder selected on the left.">
            {uploading ? 'Uploading…' : 'Upload'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => upload(e.target.files)}
          />
        </div>
      </div>

      {stats && (
        <div className="stat-grid">
          <div className="stat"><div className="label">Total</div><div className="value">{stats.totalFiles}</div></div>
          <div className="stat" data-tip="The combined size of every file in the library."><div className="label">Size</div><div className="value">{humanSize(stats.totalSize)}</div></div>
          <div className="stat"><div className="label">Images</div><div className="value">{stats.images}</div></div>
          <div className="stat"><div className="label">Videos</div><div className="value">{stats.videos}</div></div>
          <div className="stat"><div className="label">Documents</div><div className="value">{stats.documents}</div></div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '220px 1fr', gap: '1rem' }}>
        <aside className="admin-card" style={{ padding: '.75rem' }}>
          <div style={{ fontSize: '.8rem', textTransform: 'uppercase', color: 'var(--ink-muted)', marginBottom: '.5rem' }}>Folders</div>
          <button
            className="btn secondary"
            style={{ width: '100%', justifyContent: 'flex-start', background: folder === '' ? 'var(--brand)' : 'transparent', color: folder === '' ? '#fff' : undefined, marginBottom: '.25rem' }}
            onClick={() => setFolder('')}
            data-tip="Show files from every folder."
          >
            All files {stats ? `(${stats.totalFiles})` : ''}
          </button>
          {folders.map((f) => (
            <button
              key={f.name}
              className="btn secondary"
              style={{ width: '100%', justifyContent: 'flex-start', background: folder === f.name ? 'var(--brand)' : 'transparent', color: folder === f.name ? '#fff' : undefined, marginBottom: '.25rem' }}
              onClick={() => setFolder(f.name)}
            >
              {f.name} ({f.count})
            </button>
          ))}

          <div style={{ fontSize: '.8rem', textTransform: 'uppercase', color: 'var(--ink-muted)', margin: '1rem 0 .5rem' }}>Type</div>
          {['', 'image', 'video', 'document'].map((k) => (
            <button
              key={k || 'all'}
              className="btn secondary"
              style={{ width: '100%', justifyContent: 'flex-start', background: kind === k ? 'var(--brand)' : 'transparent', color: kind === k ? '#fff' : undefined, marginBottom: '.25rem', textTransform: 'capitalize' }}
              onClick={() => setKind(k)}
              data-tip={k ? `Show only ${k} files.` : 'Show every type of file.'}
            >
              {k || 'All types'}
            </button>
          ))}
        </aside>

        <div>
          <div className="admin-card">
            <form onSubmit={(e) => { e.preventDefault(); void load(); }} style={{ display: 'flex', gap: '.5rem' }}>
              <input placeholder="Search name, alt text, tags…" value={q} onChange={(e) => setQ(e.target.value)} />
              <button className="btn">Search</button>
              {selected.size > 0 && (
                <>
                  <button type="button" className="btn secondary" onClick={moveSelected} data-tip="Move the selected files to another folder.">
                    Move ({selected.size})
                  </button>
                  <button type="button" className="btn secondary" style={{ color: '#b91c1c', borderColor: '#b91c1c' }} onClick={deleteSelected} data-tip="Deletes the selected files for good after you confirm. Pages that use them will show a missing picture.">
                    Delete ({selected.size})
                  </button>
                </>
              )}
            </form>
          </div>

          {!loaded ? (
            <div className="admin-card"><p className="muted">Loading…</p></div>
          ) : files.length === 0 ? (
            <div className="admin-card">
              <p className="muted">No files. Drag + drop or click Upload.</p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '.75rem' }}>
              {files.map((f) => (
                <div key={f.id} style={{
                  background: '#fff',
                  border: selected.has(f.id) ? '2px solid var(--brand)' : '1px solid var(--border)',
                  borderRadius: 'var(--radius)',
                  overflow: 'hidden',
                  position: 'relative',
                  cursor: 'pointer',
                }}>
                  <div
                    style={{ aspectRatio: '1', background: 'var(--bg-alt) center/cover no-repeat' }}
                    onClick={() => toggleSelect(f.id)}
                    data-tip="Click to select or unselect this file for Move or Delete."
                  >
                    {f.mimeType.startsWith('image/') ? (
                      <img src={f.url} alt={f.altText ?? f.originalName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '.35rem', padding: '1rem', textAlign: 'center', color: 'var(--ink-muted)' }}>
                        <span aria-hidden="true" style={{ fontSize: '2rem' }}>
                          {f.mimeType === 'application/pdf' ? '📄' : f.mimeType.startsWith('video/') ? '🎬' : '📁'}
                        </span>
                        <span style={{ fontSize: '.72rem' }}>{f.mimeType === 'application/pdf' ? 'PDF' : f.mimeType}</span>
                      </div>
                    )}
                  </div>
                  <div style={{ padding: '.5rem' }}>
                    <div style={{ fontSize: '.85rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.originalName}>
                      {f.originalName}
                    </div>
                    <div style={{ fontSize: '.75rem', color: 'var(--ink-muted)' }}>{humanSize(f.size)}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '.3rem', marginTop: '.4rem' }}>
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ fontSize: '.72rem', padding: '.2rem .45rem' }}
                        onClick={(e) => { e.stopPropagation(); setPreviewing(f); }}
                      >
                        Preview
                      </button>
                      <a
                        className="btn secondary"
                        style={{ fontSize: '.72rem', padding: '.2rem .45rem' }}
                        href={downloadHref(f.url)}
                        download={f.originalName}
                        onClick={(e) => e.stopPropagation()}
                      >
                        Download
                      </a>
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ fontSize: '.72rem', padding: '.2rem .45rem' }}
                        onClick={() => setEditing(f)}
                        data-tip="Rename it, add alt text and tags, move it, copy its link or delete it."
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {editing && <EditDialog file={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
      {previewing && <FilePreviewModal media={previewing} onClose={() => setPreviewing(null)} />}
    </div>
  );
}

function EditDialog({ file, onClose, onSaved }: { file: MediaFile; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const confirm = useConfirm();
  const [form, setForm] = useState({
    originalName: file.originalName,
    altText: file.altText ?? '',
    folder: file.folder,
    tags: (file.tags ?? []).join(', '),
  });
  const [busy, setBusy] = useState(false);
  const [showPdf, setShowPdf] = useState(false);
  const isPdf = file.mimeType === 'application/pdf';

  const save = async () => {
    setBusy(true);
    try {
      await api.patch(`/admin/media/${file.id}`, {
        ...form,
        tags: form.tags.split(',').map((s) => s.trim()).filter(Boolean),
      });
      onSaved();
    } catch (e: any) { toast.error(errorMessage(e)); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!(await confirm({ title: 'Delete this file?', confirmLabel: 'Delete', danger: true }))) return;
    await api.del(`/admin/media/${file.id}`);
    onSaved();
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.5)', display: 'flex', justifyContent: 'flex-end', zIndex: 100 }} onClick={onClose}>
      <div style={{ width: 480, background: '#fff', padding: '1.5rem', overflow: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <h2>Edit file</h2>
        {file.mimeType.startsWith('image/') && (
          <img src={file.url} alt="" style={{ width: '100%', borderRadius: 'var(--radius)', marginBottom: '1rem' }} />
        )}
        {isPdf && (
          <div style={{ marginBottom: '1rem' }}>
            {showPdf ? (
              <PdfPreview mediaId={file.id} fileUrl={file.url} fileName={file.originalName} maxHeight={520} />
            ) : (
              <button type="button" className="btn secondary" style={{ width: '100%' }} onClick={() => setShowPdf(true)}>
                Show PDF preview
              </button>
            )}
          </div>
        )}
        <div className="muted" style={{ fontSize: '.85rem', marginBottom: '.75rem' }}>
          {file.mimeType} · {humanSize(file.size)}
          {file.width && file.height ? ` · ${file.width}×${file.height}` : ''}
        </div>
        <div className="row" style={{ marginBottom: '1rem', gap: '.5rem' }}>
          <a className="btn" href={file.url} target="_blank" rel="noreferrer">Open in new tab</a>
          <a className="btn secondary" href={downloadHref(file.url)} download={file.originalName}>Download</a>
        </div>
        <label>Display name <Help tip="The name shown in the library." /></label>
        <input value={form.originalName} onChange={(e) => setForm({ ...form, originalName: e.target.value })} />
        <label>Alt text <Help tip="A short description of the picture for screen readers and for when it cannot load." /></label>
        <textarea rows={2} value={form.altText} onChange={(e) => setForm({ ...form, altText: e.target.value })} />
        <label>Folder <Help tip="A path such as /products. Typing a new one creates the folder." /></label>
        <input value={form.folder} onChange={(e) => setForm({ ...form, folder: e.target.value })} />
        <label>Tags (comma-separated) <Help tip="Labels that the library search also matches." /></label>
        <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
        <label>Public URL <Help tip="The link to this file. Click the box to select it, then copy." /></label>
        <input value={file.url} readOnly onFocus={(e) => e.currentTarget.select()} />
        <div className="row" style={{ marginTop: '1.5rem' }}>
          <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button className="btn secondary" style={{ color: '#b91c1c', borderColor: '#b91c1c' }} onClick={remove} data-tip="Deletes this file for good after you confirm.">Delete</button>
          <button className="btn secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
