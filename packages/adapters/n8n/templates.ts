import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  CREDENTIAL_ROLES,
  FLOW_PARAMS,
  flowSettingsSchema,
  templateFileSchema,
  type CredentialRole,
  type FlowParamValue,
  type FlowParams,
  type FlowSettings,
  type FlowTemplate,
  type N8nNode,
  type TemplateFile,
} from "./schemas.ts";

export const TEMPLATE_DIR = new URL("../../../deploy/n8n/templates/", import.meta.url);
export const WEBHOOK_NODE_TYPE = "n8n-nodes-base.webhook";
const WEBHOOK_SECRET_BYTES = 9;

export function loadTemplate(template: FlowTemplate): TemplateFile {
  const file = templateFileSchema.parse(JSON.parse(readFileSync(new URL(`${template}.json`, TEMPLATE_DIR), "utf8")));
  if (file.staticData.global.template !== template) throw new Error(`template file ${template} declares another key`);
  return file;
}

export function templateDefaults(template: FlowTemplate): FlowParams {
  return FLOW_PARAMS[template].parse(loadTemplate(template).staticData.global.params);
}

export function parseParams(
  template: FlowTemplate,
  params: Readonly<Record<string, unknown>>,
): { readonly kind: "valid"; readonly params: FlowParams } | { readonly kind: "invalid"; readonly note: string } {
  const parsed = FLOW_PARAMS[template].safeParse(params);
  if (parsed.success) return { kind: "valid", params: parsed.data };
  return { kind: "invalid", note: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") };
}

export function stableUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), `5${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join("-");
}

export function webhookPath(clientSlug: string, template: FlowTemplate): string {
  return `${clientSlug}-${template.replaceAll("_", "-")}-${randomBytes(WEBHOOK_SECRET_BYTES).toString("hex")}`;
}

function credentialRole(value: string): CredentialRole | null {
  return CREDENTIAL_ROLES.find((role) => role === value) ?? null;
}

export type TemplateBinding = {
  readonly clientSlug: string;
  readonly template: FlowTemplate;
  readonly credentials: Readonly<Record<CredentialRole, string>>;
  readonly path: string;
};

function bindNode(node: N8nNode, binding: TemplateBinding): N8nNode {
  const credentials =
    node.credentials === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(node.credentials).map(([type, ref]) => {
            const role = ref.id === null ? null : credentialRole(ref.id);
            if (role === null) throw new Error(`template ${binding.template} node ${node.name} has no credential role`);
            return [type, { id: binding.credentials[role], name: `${role} (${binding.clientSlug})` }];
          }),
        );
  const bound = credentials === undefined ? node : { ...node, credentials };
  if (node.type !== WEBHOOK_NODE_TYPE) return bound;
  return {
    ...bound,
    parameters: { ...node.parameters, path: binding.path },
    webhookId: stableUuid(`${binding.clientSlug}/${binding.path}`),
  };
}

export type TemplateWorkflow = {
  readonly name: string;
  readonly nodes: readonly N8nNode[];
  readonly connections: Readonly<Record<string, unknown>>;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly staticData: {
    readonly global: {
      readonly template: FlowTemplate;
      readonly params: FlowParams;
      readonly settings: FlowSettings;
    };
  };
};

export function buildWorkflow(
  binding: TemplateBinding,
  input: {
    readonly name: string;
    readonly settings: FlowSettings;
    readonly params: Readonly<Record<string, FlowParamValue>>;
  },
): TemplateWorkflow {
  const file = loadTemplate(binding.template);
  const params = FLOW_PARAMS[binding.template].parse({ ...file.staticData.global.params, ...input.params });
  return {
    name: input.name,
    nodes: file.nodes.map((node) => bindNode(node, binding)),
    connections: file.connections,
    settings: file.settings,
    staticData: {
      global: { template: binding.template, params, settings: flowSettingsSchema.parse(input.settings) },
    },
  };
}
