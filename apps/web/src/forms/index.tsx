// Form state (R0 LLD §12): React Hook Form + Zod. The R0 `@ems/contracts` package holds only event/job schemas (no API
// DTO schemas yet), so the client schemas live in `forms/schemas.ts` and mirror only the rules the server states
// unambiguously (required, shape of ids/dates/e-mail/JSON). The server stays the authority and its 4xx still show.
import { zodResolver } from '@hookform/resolvers/zod';
import { useId, type ReactNode } from 'react';
import {
  useForm,
  type DefaultValues,
  type FieldValues,
  type Path,
  type Resolver,
  type UseFormReturn,
} from 'react-hook-form';
import type { z } from 'zod';

import { useI18n, type MessageKey } from '../i18n/index.js';

/** Zod messages are i18n keys (`form.required`, ...), resolved at render time. */
export function useZodForm<S extends z.ZodType<FieldValues, FieldValues>>(
  schema: S,
  defaults: DefaultValues<z.input<S>>,
): UseFormReturn<z.input<S>, unknown, z.output<S>> {
  return useForm<z.input<S>, unknown, z.output<S>>({
    resolver: zodResolver(schema as never) as unknown as Resolver<z.input<S>, unknown, z.output<S>>,
    defaultValues: defaults,
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  });
}

type FormLike<T extends FieldValues> = UseFormReturn<T, unknown, FieldValues>;

function useFieldError<T extends FieldValues>(
  form: FormLike<T>,
  name: Path<T>,
): string | undefined {
  const { t } = useI18n();
  const raw = form.formState.errors[name]?.message;
  if (typeof raw !== 'string') return undefined;
  return raw.startsWith('form.') ? t(raw as MessageKey) : raw;
}

function Frame({
  label,
  error,
  id,
  children,
}: {
  label: string;
  error: string | undefined;
  id: string;
  children: ReactNode;
}) {
  // The error is a sibling of the label (not inside it) so it never becomes part of the control's accessible name;
  // the control points at it with aria-describedby.
  return (
    <>
      <label className="field" htmlFor={id}>
        <span>{label}</span>
        {children}
      </label>
      {error ? (
        <small className="field-error" id={`${id}-err`} role="alert">
          {error}
        </small>
      ) : null}
    </>
  );
}

export function TextField<T extends FieldValues>({
  form,
  name,
  label,
  type = 'text',
  placeholder,
}: {
  form: FormLike<T>;
  name: Path<T>;
  label: string;
  type?: string;
  placeholder?: string;
}) {
  const id = useId();
  const error = useFieldError(form, name);
  return (
    <Frame label={label} error={error} id={id}>
      <input
        id={id}
        type={type}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        {...form.register(name)}
      />
    </Frame>
  );
}

export function TextAreaField<T extends FieldValues>({
  form,
  name,
  label,
  rows = 6,
}: {
  form: FormLike<T>;
  name: Path<T>;
  label: string;
  rows?: number;
}) {
  const id = useId();
  const error = useFieldError(form, name);
  return (
    <Frame label={label} error={error} id={id}>
      <textarea
        id={id}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        {...form.register(name)}
      />
    </Frame>
  );
}

export function SelectField<T extends FieldValues>({
  form,
  name,
  label,
  options,
  labelOf,
}: {
  form: FormLike<T>;
  name: Path<T>;
  label: string;
  options: readonly string[];
  labelOf?: (v: string) => string;
}) {
  const id = useId();
  const error = useFieldError(form, name);
  return (
    <Frame label={label} error={error} id={id}>
      <select
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        {...form.register(name)}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {labelOf ? labelOf(o) : o}
          </option>
        ))}
      </select>
    </Frame>
  );
}

export function CheckField<T extends FieldValues>({
  form,
  name,
  label,
}: {
  form: FormLike<T>;
  name: Path<T>;
  label: string;
}) {
  return (
    <label>
      <input type="checkbox" {...form.register(name)} /> {label}
    </label>
  );
}

/** `<form>` that validates with the schema and calls `onValid` only for valid input. */
export function Form<T extends FieldValues, O extends FieldValues>({
  form,
  onValid,
  children,
}: {
  form: UseFormReturn<T, unknown, O>;
  onValid: (values: O) => void | Promise<void>;
  children: ReactNode;
}) {
  return (
    <form noValidate onSubmit={(e) => void form.handleSubmit((v) => onValid(v))(e)}>
      {children}
    </form>
  );
}
