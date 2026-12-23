"use client";

import { LIMITS } from "@citeladder/core";
import { Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent } from "react";
import { failureText, sendJson } from "@/lib/send-json";
import { videoCover } from "@/lib/video-cover";

type Scope = { readonly clientId: string; readonly draftId: string };

const ACCEPTED_TYPES = "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm";
const COVER_TYPES = "image/png,image/jpeg";
const BYTES_PER_MB = 1_048_576;

const base = (scope: Scope) => `/api/c/${scope.clientId}/ad-drafts/${scope.draftId}/assets`;

async function base64Of(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunk = 0x8000;
  const parts: string[] = [];
  for (let start = 0; start < bytes.length; start += chunk) {
    parts.push(String.fromCodePoint(...bytes.subarray(start, start + chunk)));
  }
  return btoa(parts.join(""));
}

async function encoded(file: Blob) {
  return { content_type: file.type, data: await base64Of(file) };
}

function tooBig(file: File, bytes: number): string | null {
  return file.size > bytes ? `${file.name} is over ${bytes / BYTES_PER_MB} MB. Export a smaller one.` : null;
}

async function sendVisual(scope: Scope, file: File): Promise<string | null> {
  const problem = tooBig(file, LIMITS.adAssetBytes);
  if (problem !== null) return problem;
  const frame = file.type.startsWith("video/") ? await videoCover(file) : null;
  const result = await sendJson({
    url: base(scope),
    method: "POST",
    body: { ...(await encoded(file)), file_name: file.name, cover: frame === null ? null : await encoded(frame) },
  });
  return result.kind === "ok" ? null : `${file.name}: ${failureText(result)}`;
}

const unreadable = (file: File) => `${file.name} could not be read. Choose it again.`;

async function sendEachInOrder(scope: Scope, files: readonly File[]): Promise<readonly string[]> {
  const problems: string[] = [];
  for (const file of files) {
    const problem = await sendVisual(scope, file).catch(() => unreadable(file));
    if (problem !== null) problems.push(problem);
  }
  return problems;
}

type PickerProps = {
  readonly label: string;
  readonly text: string;
  readonly accept: string;
  readonly multiple: boolean;
  readonly send: (files: readonly File[]) => Promise<readonly string[]>;
};

function fileCount(count: number): string {
  return count === 1 ? "1 file" : `${count} files`;
}

function FilePicker({ label, text, accept, multiple, send }: Readonly<PickerProps>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [status, setStatus] = useState("");
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const files = [...(input.files ?? [])];
    if (files.length === 0) return;
    setBusy(true);
    setProblems([]);
    setStatus(`Uploading ${fileCount(files.length)}`);
    const found = await send(files);
    setProblems(found);
    setStatus(`Uploaded ${files.length - found.length} of ${fileCount(files.length)}`);
    setBusy(false);
    input.value = "";
    router.refresh();
  };
  return (
    <div className="flex flex-col items-start gap-2">
      <label className="relative inline-flex">
        <span className="sr-only">{label}</span>
        <input
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={busy}
          onChange={upload}
          className="peer absolute inset-0 cursor-pointer opacity-0 disabled:cursor-default"
        />
        <span
          aria-hidden
          className="pointer-events-none inline-flex h-8 items-center rounded-md bg-card px-3 text-sm leading-5 font-medium text-foreground shadow-control peer-hover:bg-muted peer-focus-visible:outline-2 peer-focus-visible:outline-ring"
        >
          {busy ? "Uploading" : text}
        </span>
      </label>
      <span role="status" className="sr-only">
        {status}
      </span>
      {problems.length === 0 ? null : (
        <div role="alert" className="flex flex-col gap-1">
          {problems.map((problem) => (
            <Text as="p" key={problem} className="m-0 text-negative">
              {problem}
            </Text>
          ))}
        </div>
      )}
    </div>
  );
}

export function UploadVisual({ scope }: Readonly<{ scope: Scope }>) {
  return (
    <FilePicker
      label="Upload visuals"
      text="Upload visuals"
      accept={ACCEPTED_TYPES}
      multiple
      send={(files) => sendEachInOrder(scope, files)}
    />
  );
}

export function UploadCover({
  scope,
  assetId,
  label,
  replace,
}: Readonly<{ scope: Scope; assetId: string; label: string; replace: boolean }>) {
  const verb = replace ? "Replace" : "Add";
  const send = async ([file]: readonly File[]) => {
    if (file === undefined) return [];
    const problem = tooBig(file, LIMITS.adCoverBytes);
    if (problem !== null) return [problem];
    const body = await encoded(file).catch(() => null);
    if (body === null) return [unreadable(file)];
    const result = await sendJson({ url: `${base(scope)}/${assetId}/cover`, method: "POST", body });
    return result.kind === "ok" ? [] : [failureText(result)];
  };
  return (
    <FilePicker
      label={`${verb} the cover of ${label}`}
      text={`${verb} cover`}
      accept={COVER_TYPES}
      multiple={false}
      send={send}
    />
  );
}
