import type { ComponentPropsWithoutRef } from "react";
import { cn } from "../lib/cn";
import { Text } from "./text";

export type FieldProps = Omit<ComponentPropsWithoutRef<"input">, "id"> & {
  id: string;
  label: string;
  help?: string | undefined;
  error?: string | undefined;
};

export function Field({
  id,
  label,
  help,
  error,
  className,
  "aria-describedby": extraDescription,
  ...props
}: Readonly<FieldProps>) {
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [
    error === undefined ? undefined : errorId,
    help === undefined ? undefined : helpId,
    extraDescription,
  ]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Text as="label" variant="label" htmlFor={id}>
        {label}
      </Text>
      <input
        {...props}
        id={id}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy === "" ? undefined : describedBy}
        className={cn(
          "h-8 w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm leading-5 text-foreground placeholder:text-muted-foreground aria-[invalid=true]:border-negative",
          className,
        )}
      />
      {error === undefined ? null : (
        <Text as="p" id={errorId} variant="caption" className="m-0 text-negative">
          {error}
        </Text>
      )}
      {help === undefined ? null : (
        <Text as="p" id={helpId} variant="caption" tone="secondary" className="m-0">
          {help}
        </Text>
      )}
    </div>
  );
}

export type TextAreaFieldProps = Omit<ComponentPropsWithoutRef<"textarea">, "id"> & {
  id: string;
  label: string;
  error?: string | undefined;
};

export function TextAreaField({
  id,
  label,
  error,
  className,
  "aria-describedby": extraDescription,
  ...props
}: Readonly<TextAreaFieldProps>) {
  const errorId = `${id}-error`;
  const describedBy = [error === undefined ? undefined : errorId, extraDescription]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Text as="label" variant="label" htmlFor={id}>
        {label}
      </Text>
      <textarea
        rows={3}
        {...props}
        id={id}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy === "" ? undefined : describedBy}
        className={cn(
          "w-full min-w-0 resize-y rounded-md border border-input bg-card px-3 py-2 text-sm leading-5 text-foreground aria-[invalid=true]:border-negative",
          className,
        )}
      />
      {error === undefined ? null : (
        <Text as="p" id={errorId} variant="caption" className="m-0 text-negative">
          {error}
        </Text>
      )}
    </div>
  );
}

export type ChoiceProps = Omit<ComponentPropsWithoutRef<"input">, "type"> & {
  type?: "radio" | "checkbox";
  label: string;
};

export function Choice({ label, type = "radio", className, ...props }: Readonly<ChoiceProps>) {
  return (
    <label className={cn("inline-flex h-8 min-w-0 items-center gap-2 text-sm leading-5 text-foreground", className)}>
      <input type={type} className="size-4 shrink-0 accent-primary" {...props} />
      {label}
    </label>
  );
}

export type SelectFieldProps = Omit<ComponentPropsWithoutRef<"select">, "id"> & {
  id: string;
  label: string;
  error?: string | undefined;
};

export function SelectField({
  id,
  label,
  error,
  className,
  children,
  "aria-describedby": extraDescription,
  ...props
}: Readonly<SelectFieldProps>) {
  const errorId = `${id}-error`;
  const describedBy = [error === undefined ? undefined : errorId, extraDescription]
    .filter((part) => part !== undefined && part !== "")
    .join(" ");
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Text as="label" variant="label" htmlFor={id}>
        {label}
      </Text>
      <select
        {...props}
        id={id}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy === "" ? undefined : describedBy}
        className={cn(
          "h-8 w-full min-w-0 rounded-md border border-input bg-card px-2 text-sm leading-5 text-foreground aria-[invalid=true]:border-negative",
          className,
        )}
      >
        {children}
      </select>
      {error === undefined ? null : (
        <Text as="p" id={errorId} variant="caption" className="m-0 text-negative">
          {error}
        </Text>
      )}
    </div>
  );
}
