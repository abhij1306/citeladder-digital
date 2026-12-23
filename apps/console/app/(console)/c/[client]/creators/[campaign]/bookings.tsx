"use client";

import {
  LIMITS,
  bookingRequestSchema,
  bookingTermsSchema,
  CREATOR_PAYMENTS,
  DELIVERABLE_KINDS,
  DELIVERABLE_NAMES,
  newDeliverableSchema,
  paiseToRupees,
  rupeesToPaise,
} from "@citeladder/core";
import { Field, SelectField, type ButtonProps } from "@citeladder/ui";
import { useState } from "react";
import { FormDialog, optionalText, textValue, type FieldErrors } from "@/components/send-form";
import { PAYMENT_NAMES, type BookingView } from "@/lib/creators";

const TERM_MESSAGES = {
  creator_id: "Choose a creator.",
  fee_paise: "Enter the fee in rupees. Use 0 when there is none.",
  product_cost_paise: "Enter the cost in rupees. Use 0 when nothing was sent.",
  coupon_code: `Use ${LIMITS.creatorCodeCharsMin} to ${LIMITS.creatorCodeCharsMax} letters, digits, dashes or underscores.`,
};
const TAKEN = {
  coupon_code: "Another creator already uses this code. Each creator needs their own.",
  creator_id: "This creator is already in the campaign.",
};

function paiseFrom(form: FormData, name: string): number {
  const text = textValue(form, name).replaceAll(",", "");
  const rupees = /^\d+(?:\.\d{1,2})?$/.test(text) ? Number(text) : Number.NaN;
  return rupees <= paiseToRupees(LIMITS.creatorFeePaiseMax) ? rupeesToPaise(rupees) : Number.NaN;
}

function readTerms(form: FormData) {
  return {
    fee_paise: paiseFrom(form, "fee_paise"),
    product_cost_paise: paiseFrom(form, "product_cost_paise"),
    coupon_code: optionalText(form, "coupon_code"),
    payment: textValue(form, "payment"),
  };
}

function TermFields({ errors, terms }: Readonly<{ errors: FieldErrors; terms?: BookingView["terms"] }>) {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2">
        <Field
          id="booking-fee"
          name="fee_paise"
          label="Agreed fee (₹)"
          inputMode="decimal"
          defaultValue={terms === undefined ? "" : paiseToRupees(terms.feePaise)}
          error={errors["fee_paise"]}
        />
        <Field
          id="booking-product-cost"
          name="product_cost_paise"
          label="Products sent (₹)"
          inputMode="decimal"
          defaultValue={paiseToRupees(terms?.productCostPaise ?? 0)}
          error={errors["product_cost_paise"]}
        />
      </div>
      <Field
        id="booking-code"
        name="coupon_code"
        label="Coupon code (optional)"
        autoComplete="off"
        help="Create the same code in Shopify. Without a code, this creator's sales are not measured."
        defaultValue={terms?.code ?? ""}
        error={errors["coupon_code"]}
      />
      <SelectField id="booking-payment" name="payment" label="Payment" defaultValue={terms?.payment ?? "agreed"}>
        {CREATOR_PAYMENTS.map((payment) => (
          <option key={payment} value={payment}>
            {PAYMENT_NAMES[payment]}
          </option>
        ))}
      </SelectField>
    </>
  );
}

export type CreatorChoice = { readonly id: string; readonly name: string; readonly handle: string };

export function BookCreator({
  clientId,
  campaignId,
  creators,
  variant,
}: Readonly<{
  clientId: string;
  campaignId: string;
  creators: readonly CreatorChoice[];
  variant?: ButtonProps["variant"];
}>) {
  return (
    <FormDialog
      trigger="Book a creator"
      variant={variant}
      title="Book a creator"
      request={{ url: `/api/c/${clientId}/creator-campaigns/${campaignId}/bookings`, method: "POST" }}
      schema={bookingRequestSchema}
      messages={TERM_MESSAGES}
      taken={TAKEN}
      submitLabel="Book creator"
      read={(form) => ({ creator_id: textValue(form, "creator_id"), ...readTerms(form) })}
    >
      {(errors) => (
        <>
          <SelectField
            id="booking-creator"
            name="creator_id"
            label="Creator"
            defaultValue=""
            error={errors["creator_id"]}
          >
            <option value="" disabled>
              Choose a creator
            </option>
            {creators.map((creator) => (
              <option key={creator.id} value={creator.id}>
                {`${creator.name}, @${creator.handle}`}
              </option>
            ))}
          </SelectField>
          <TermFields errors={errors} />
        </>
      )}
    </FormDialog>
  );
}

export function EditBooking({ clientId, booking }: Readonly<{ clientId: string; booking: BookingView }>) {
  return (
    <FormDialog
      trigger="Edit"
      triggerLabel={`Edit terms for ${booking.creator}`}
      variant="ghost"
      size="sm"
      title={`Terms for ${booking.creator}`}
      request={{ url: `/api/c/${clientId}/creator-bookings/${booking.id}`, method: "PATCH" }}
      schema={bookingTermsSchema}
      messages={TERM_MESSAGES}
      taken={TAKEN}
      submitLabel="Save terms"
      read={readTerms}
    >
      {(errors) => <TermFields errors={errors} terms={booking.terms} />}
    </FormDialog>
  );
}

export function AddDeliverable({
  clientId,
  bookings,
}: Readonly<{ clientId: string; bookings: readonly Pick<BookingView, "id" | "creator">[] }>) {
  const [bookingId, setBookingId] = useState(bookings[0]?.id ?? "");
  return (
    <FormDialog
      trigger="Add deliverable"
      title="Add a deliverable"
      request={{ url: `/api/c/${clientId}/creator-bookings/${bookingId}/deliverables`, method: "POST" }}
      schema={newDeliverableSchema}
      messages={{ due_on: "Choose the date it is due." }}
      submitLabel="Add deliverable"
      read={(form) => ({ kind: textValue(form, "kind"), due_on: textValue(form, "due_on") })}
    >
      {(errors) => (
        <>
          <SelectField
            id="deliverable-booking"
            label="Creator"
            value={bookingId}
            onChange={(event) => setBookingId(event.currentTarget.value)}
          >
            {bookings.map((booking) => (
              <option key={booking.id} value={booking.id}>
                {booking.creator}
              </option>
            ))}
          </SelectField>
          <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2">
            <SelectField id="deliverable-kind" name="kind" label="What" defaultValue="reel">
              {DELIVERABLE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {DELIVERABLE_NAMES[kind]}
                </option>
              ))}
            </SelectField>
            <Field id="deliverable-due" name="due_on" type="date" label="Due" error={errors["due_on"]} />
          </div>
        </>
      )}
    </FormDialog>
  );
}
