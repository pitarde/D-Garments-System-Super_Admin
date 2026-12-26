import { useEffect, useRef, useState } from 'react';
import { errorText, useLanguage } from '../i18n/index.jsx';
import { useRepo } from '../lib/context.jsx';
import { shrinkImage } from '../lib/image.js';
import { PortalError } from '../lib/models.js';
import { mapPortalError } from '../lib/repository.js';
import { Dialog, NoticeBox, Skeleton, Spinner, useConfirm, useDialogs } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';

/** Shows a file (Blob); its temporary address is given back afterwards. */
function BlobImage({ blob, alt }) {
  const img = useRef(null);
  useEffect(() => {
    const url = URL.createObjectURL(blob);
    img.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return <img ref={img} alt={alt} />;
}

/**
 * The image of a style or operation (Ken, 2026-12-26; optional): look at it,
 * add or change it (a preview first, then Save) and remove it. Employees and
 * Dina open it in the app with View.
 */
export function ImageDialog({ kind, item, onClose }) {
  const { t } = useLanguage();
  const repo = useRepo();
  const confirm = useConfirm();
  const { showToast } = useDialogs();
  const input = useRef(null);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(null); // 'read' | 'save'
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const shown = draft ?? saved;

  useEffect(() => {
    let here = true;
    if (item.image) {
      repo.image(item.image).then(
        (blob) => here && setSaved(blob),
        () => here && setFailed(true),
      );
    }
    return () => {
      here = false;
    };
  }, [repo, item.image, attempt]);

  const choose = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file can be chosen again
    if (!file) return;
    setError(null);
    setBusy('read');
    try {
      setDraft(await shrinkImage(file));
    } catch {
      setError(PortalError.imageUnreadable);
    }
    setBusy(null);
  };

  const run = async (blob, message) => {
    setBusy('save');
    setError(null);
    try {
      await repo.setImage(kind, item.id, blob);
      onClose(true);
      showToast(message);
    } catch (e) {
      setError(mapPortalError(e).error);
      setBusy(null);
    }
  };
  const remove = async () => {
    const ok = await confirm({
      title: t('removeImageTitle'),
      body: t('removeImageBody', { name: item.name }),
      confirmLabel: t('removeImage'),
    });
    if (ok) run(null, t('imageRemoved'));
  };

  const retry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };
  const loading = item.image && !draft && !saved && !failed;
  return (
    <Dialog
      closeX
      busy={busy === 'save'}
      title={t('imageOf', { name: item.name })}
      onClose={() => onClose(false)}
      actions={
        draft ? (
          <>
            <button type="button" className="btn btn-outline" disabled={busy != null} onClick={() => setDraft(null)}>
              {t('cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy != null}
              onClick={() => run(draft, t('imageSaved'))}
            >
              {busy === 'save' && <Spinner />} {t('saveImage')}
            </button>
          </>
        ) : (
          <>
            {item.image && (
              <button type="button" className="btn btn-outline-danger" disabled={busy != null} onClick={remove}>
                {t('removeImage')}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy != null}
              onClick={() => input.current?.click()}
            >
              {busy ? <Spinner /> : !item.image && <Icon name="add" size={20} />}{' '}
              {t(item.image ? 'changeImage' : 'addImage')}
            </button>
          </>
        )
      }
    >
      <div className="image-frame">
        {shown ? (
          <BlobImage blob={shown} alt={t('imageOf', { name: item.name })} />
        ) : loading ? (
          <span role="progressbar" aria-label={t('imageOf', { name: item.name })} className="image-loading">
            <Skeleton height={260} />
          </span>
        ) : (
          <span className="image-none">
            <Icon name="image_outlined" size={36} />
            <span>{t(failed ? 'imageFailed' : 'noImageYet')}</span>
            {failed && (
              <button type="button" className="btn btn-text" onClick={retry}>
                {t('retry')}
              </button>
            )}
          </span>
        )}
      </div>
      <p className="small muted image-hint">{t('imageHint')}</p>
      {error && <NoticeBox kind="error">{errorText(t, error)}</NoticeBox>}
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="visually-hidden"
        tabIndex={-1}
        aria-label={t('chooseImage')}
        onChange={choose}
      />
    </Dialog>
  );
}

/** Opens it from a row: "+ Add image", or "View" when there is one (Ken, 2026-12-26). */
export function ImageButton({ item, onClick }) {
  const { t } = useLanguage();
  const label = t(item.image ? 'viewImage' : 'addImage');
  return (
    <button
      type="button"
      className={`btn btn-outline btn-image${item.image ? ' has-image' : ''}`}
      aria-label={item.image ? t('viewImageOf', { name: item.name }) : `${label}: ${item.name}`}
      onClick={onClick}
    >
      {!item.image && <Icon name="add" size={18} />} {label}
    </button>
  );
}
