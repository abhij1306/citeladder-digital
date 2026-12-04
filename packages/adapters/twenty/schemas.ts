import { z } from "zod";

export const SUPPORTED_OPERANDS = [
  "IS",
  "IS_NOT",
  "CONTAINS",
  "DOES_NOT_CONTAIN",
  "IS_EMPTY",
  "IS_NOT_EMPTY",
  "GREATER_THAN_OR_EQUAL",
  "LESS_THAN_OR_EQUAL",
  "IS_BEFORE",
  "IS_AFTER",
] as const;
export type SupportedOperand = (typeof SUPPORTED_OPERANDS)[number];

export const CONSENT_FIELDS = [
  { name: "emailOptIn", label: "Email opt-in", type: "BOOLEAN" },
  { name: "whatsappOptIn", label: "WhatsApp opt-in", type: "BOOLEAN" },
  { name: "consentAt", label: "Consent at", type: "DATE_TIME" },
  { name: "consentSource", label: "Consent source", type: "TEXT" },
] as const;

const timestamp = z.iso.datetime({ offset: true });

export const fieldSchema = z.object({ id: z.string(), name: z.string(), type: z.string() });
export type TwentyField = z.infer<typeof fieldSchema>;

export const objectSchema = z.object({
  id: z.string(),
  nameSingular: z.string(),
  fields: z.array(fieldSchema),
});
export type TwentyObject = z.infer<typeof objectSchema>;

export const objectsResponseSchema = z.object({ data: z.array(objectSchema.omit({ fields: true })) });

export const viewFilterSchema = z.object({
  id: z.string(),
  fieldMetadataId: z.string(),
  operand: z.string(),
  value: z.string(),
  subFieldName: z.string().nullable(),
  viewFilterGroupId: z.string().nullable(),
  relationTargetFieldMetadataId: z.string().nullish(),
});
export type TwentyViewFilter = z.infer<typeof viewFilterSchema>;

export const viewSchema = z.object({
  id: z.string(),
  name: z.string(),
  objectMetadataId: z.string(),
  type: z.string(),
  anyFieldFilterValue: z.string().nullish(),
  viewFilters: z.array(viewFilterSchema).default([]),
});
export type TwentyView = z.infer<typeof viewSchema>;

const pageInfoSchema = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() });

export const viewsResponseSchema = z.object({ data: z.array(viewSchema), pageInfo: pageInfoSchema });
export const createdSchema = z.object({ id: z.string() });

const nullableText = z
  .string()
  .nullish()
  .transform((value) => value ?? null);

export const personSchema = z
  .object({
    id: z.string(),
    emails: z.object({ primaryEmail: nullableText, additionalEmails: z.array(z.string()).nullish() }).nullish(),
    phones: z.object({ primaryPhoneNumber: nullableText, primaryPhoneCallingCode: nullableText }).loose().nullish(),
    emailOptIn: z.boolean().nullish(),
    whatsappOptIn: z.boolean().nullish(),
    consentAt: timestamp.nullish(),
    consentSource: z.string().nullish(),
  })
  .catchall(z.unknown());
export type TwentyPerson = z.infer<typeof personSchema>;

export const peopleResponseSchema = z.object({
  data: z.object({ people: z.array(personSchema) }),
  pageInfo: pageInfoSchema,
});

export const updatePersonResponseSchema = z.object({ data: z.object({ updatePerson: personSchema }) });
