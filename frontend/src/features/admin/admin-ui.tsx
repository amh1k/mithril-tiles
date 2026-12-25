import { useId, type ComponentProps, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

type AdminFormProps = {
  title: string;
  description?: string;
  closeLabel: string;
  submitLabel: string;
  isSaving: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
};

export function AdminForm({
  children,
  closeLabel,
  description,
  isSaving,
  onClose,
  onSubmit,
  submitLabel,
  title,
}: AdminFormProps) {
  return (
    <section className="admin-form">
      <Button
        aria-label={closeLabel}
        className="admin-form__close"
        onClick={onClose}
        size="icon"
        variant="ghost"
      >
        <Icon name="close" />
      </Button>
      <h2 className="admin-form__title">{title}</h2>
      {description && <p className="muted">{description}</p>}
      <form className="admin-form__fields" onSubmit={onSubmit}>
        {children}
        <div className="admin-form__actions">
          <Button onClick={onClose} variant="secondary">
            Cancel
          </Button>
          <Button aria-busy={isSaving || undefined} disabled={isSaving} type="submit">
            {submitLabel}
          </Button>
        </div>
      </form>
    </section>
  );
}

export function SelectField({
  label,
  ...props
}: ComponentProps<"select"> & { label: string }) {
  const id = useId();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <select className="input" id={id} {...props} />
    </div>
  );
}

export function CheckField({
  label,
  ...props
}: Omit<ComponentProps<"input">, "type"> & { label: string }) {
  return (
    <label className="check-field">
      <input type="checkbox" {...props} />
      {label}
    </label>
  );
}

type LedgerRowProps = {
  name: string;
  isActive: boolean;
  isDeleting: boolean;
  onDelete: () => void;
  onEdit: () => void;
  children: ReactNode;
};

export function LedgerRow({
  children,
  isActive,
  isDeleting,
  name,
  onDelete,
  onEdit,
}: LedgerRowProps) {
  return (
    <li className="ledger__row">
      <div className="ledger__text">
        <h2 className="ledger__name">{name}</h2>
        {children}
      </div>
      <span className={isActive ? "state state--on" : "state"}>
        {isActive ? "Active" : "Inactive"}
      </span>
      <div className="ledger__actions">
        <Button
          aria-label={`Edit ${name}`}
          onClick={onEdit}
          size="sm"
          variant="secondary"
        >
          Edit
        </Button>
        <Button
          aria-label={`Delete ${name}`}
          disabled={isDeleting}
          onClick={onDelete}
          size="sm"
          variant="destructive"
        >
          {isDeleting ? "Deleting…" : "Delete"}
        </Button>
      </div>
    </li>
  );
}
