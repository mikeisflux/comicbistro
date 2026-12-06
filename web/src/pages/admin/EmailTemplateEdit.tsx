import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api/client';
import { RichTextEditor } from '../../components/RichTextEditor';
import { useToast, useConfirm, errorMessage } from '../../components/admin/ui';
import { Help } from '../../components/Tips';

export function AdminEmailTemplateEdit() {
  const toast = useToast(); const confirm = useConfirm();
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', subject: '', html: '', text: '' });
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(isNew);

  useEffect(() => {
    if (!isNew && id) {
      void api.get<{ template: any }>(`/admin/email/templates/${id}`).then((r) => {
        setForm({
          name: r.template.name,
          subject: r.template.subject,
          html: r.template.html,
          text: r.template.text ?? '',
        });
      }).finally(() => setLoaded(true));
    }
  }, [id, isNew]);

  const save = async () => {
    setSaving(true);
    try {
      if (isNew) {
        const r = await api.post<{ template: { id: string } }>('/admin/email/templates', form);
        navigate(`/admin/email/templates/${r.template.id}`);
      } else {
        await api.put(`/admin/email/templates/${id}`, form);
        toast.success('Saved.');
      }
    } catch (e: any) { toast.error(errorMessage(e)); }
    finally { setSaving(false); }
  };

  const remove = async () => {
    if (!id || !(await confirm({ title: 'Archive template?', confirmLabel: 'Archive', danger: true }))) return;
    await api.del(`/admin/email/templates/${id}`);
    navigate('/admin/email');
  };

  if (!loaded) return <p className="muted">Loading…</p>;

  return (
    <div>
      <Link className="admin-back" to="/admin/email">← Email</Link>
      <div className="spread" style={{ marginBottom: '1rem' }}>
        <h1 style={{ margin: 0 }}>{isNew ? 'New template' : form.name || 'Edit template'}</h1>
        <div className="row">
          {!isNew && <button className="btn secondary" onClick={remove} data-tip="Hides this template from the lists after you confirm. Campaigns already made from it are not changed.">Archive</button>}
          <button className="btn" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
      <div className="admin-card">
        <label>Name <Help tip="Only staff see this name, in the template lists." /></label>
        <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <label>Subject <Help tip="The subject line a campaign starts with when it loads this template." /></label>
        <input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
        <label>HTML body</label>
        <RichTextEditor value={form.html} onChange={(html) => setForm({ ...form, html })} />
        <label style={{ marginTop: '1rem' }}>Plain text fallback (optional) <Help tip="Shown by mail apps that cannot display formatted email. Inbox replies insert this text when it is filled in." /></label>
        <textarea rows={4} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />
        <p className="muted" style={{ fontSize: '.85rem', marginTop: '.5rem' }}>
          Use <code>{'{{first_name}}'}</code>, <code>{'{{email}}'}</code>, etc. — substitution happens at campaign render time.
        </p>
      </div>
    </div>
  );
}
