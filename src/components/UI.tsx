import { AlertCircle, Check, CheckCircle2, ChevronDown, Info, LoaderCircle, Search, X } from 'lucide-react';
import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../context/AppContext';
import { getInitials } from '../lib/format';

export function Button({ children, variant = 'primary', size = 'md', loading, icon, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: ReactNode;
}) {
  return <button className={`button button--${variant} button--${size} ${className}`} {...props} disabled={props.disabled || loading}>
    {loading ? <LoaderCircle className="spin" size={17} /> : icon}{children}
  </button>;
}

export function Avatar({ name, src, size = 'md', square = false }: { name: string; src?: string; size?: 'sm' | 'md' | 'lg' | 'xl'; square?: boolean }) {
  return <span className={`avatar avatar--${size} ${square ? 'avatar--square' : ''}`}>
    {src ? <img src={src} alt="" /> : getInitials(name)}
  </span>;
}

export function Badge({ children, tone = 'neutral', dot = false }: { children: ReactNode; tone?: 'green' | 'gold' | 'red' | 'blue' | 'neutral'; dot?: boolean }) {
  return <span className={`badge badge--${tone}`}>{dot && <i />}{children}</span>;
}

export function Field({ label, hint, error, required, children, className = '' }: { label: string; hint?: string; error?: string; required?: boolean; children: ReactNode; className?: string }) {
  return <label className={`field ${error ? 'field--error' : ''} ${className}`}>
    <span className="field__label">{label}{required && <em> *</em>}</span>
    {children}
    {(error || hint) && <span className="field__hint">{error ? <><AlertCircle size={13} />{error}</> : hint}</span>}
  </label>;
}

export function Input({ icon, className = '', ...props }: InputHTMLAttributes<HTMLInputElement> & { icon?: ReactNode }) {
  return <span className={`input-wrap ${icon ? 'input-wrap--icon' : ''}`}>{icon}<input className={`input ${className}`} {...props} /></span>;
}

export function SearchInput({ value, onChange, placeholder = 'Cari...' }: { value: string; onChange: (value: string) => void; placeholder?: string }) {
  return <Input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} icon={<Search size={17} />} aria-label={placeholder} />;
}

export function Select({ children, className = '', ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <span className={`select-wrap ${className}`}><select className="input select" {...props}>{children}</select><ChevronDown size={16} /></span>;
}

export function Modal({ open, onClose, title, description, children, size = 'md' }: {
  open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; size?: 'sm' | 'md' | 'lg';
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = previous; };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(<div className="modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className={`modal modal--${size}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <header className="modal__header"><div><h2 id="modal-title">{title}</h2>{description && <p>{description}</p>}</div><button className="icon-button" onClick={onClose} aria-label="Tutup dialog"><X size={20} /></button></header>
      <div className="modal__body">{children}</div>
    </section>
  </div>, document.body);
}

export function EmptyState({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-state__icon">{icon}</span><h3>{title}</h3><p>{description}</p>{action}</div>;
}

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  return createPortal(<div className="toast-stack" aria-live="polite">{toasts.map((toast) => <div className={`toast toast--${toast.tone}`} key={toast.id}>
    <span className="toast__icon">{toast.tone === 'success' ? <CheckCircle2 /> : toast.tone === 'error' ? <AlertCircle /> : <Info />}</span>
    <div><strong>{toast.title}</strong>{toast.description && <p>{toast.description}</p>}</div>
    <button onClick={() => dismissToast(toast.id)} aria-label="Tutup notifikasi"><X size={16} /></button>
  </div>)}</div>, document.body);
}

export function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (value: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`toggle ${checked ? 'toggle--on' : ''}`} onClick={() => onChange(!checked)} disabled={disabled}><span>{checked && <Check size={11} />}</span></button>;
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}
