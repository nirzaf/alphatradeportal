import { useEffect, useRef } from "react";
import {
  getProvinces,
  getDistrictsForProvince,
  getCitiesForDistrict,
  useLanguage,
  type User,
} from "@alphatrade/shared";
import type { DeliveryDetails } from "@/api/orders";
import type { CheckoutDraft } from "@/contexts/CartContext";

export function profileDelivery(user: Partial<User>): DeliveryDetails {
  return {
    ...(user.business_name && { business_name: user.business_name }),
    ...(user.business_type && { business_type: user.business_type }),
    recipient_name: user.contact_name ?? "",
    street_address: user.street_address ?? "",
    province: user.province ?? "",
    district: user.district ?? "",
    city: user.city ?? "",
    save_for_future: false,
  };
}
export function deliveryLine(value: DeliveryDetails) {
  return [value.street_address, value.city, value.district, value.province]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(", ");
}

export function deliveryReady(value: DeliveryDetails, user: Partial<User>) {
  return !!(
    user.phone_verified &&
    user.phone &&
    value.recipient_name.trim() &&
    value.street_address.trim() &&
    value.province &&
    value.district &&
    value.city &&
    deliveryLine(value).length <= 500 &&
    getProvinces().some((p) => p.name_en === value.province) &&
    getDistrictsForProvince(value.province).some((p) => p.name_en === value.district) &&
    getCitiesForDistrict(value.district).some((p) => p.name_en === value.city)
  );
}

type Props = {
  user: Partial<User>;
  value: DeliveryDetails;
  draft: CheckoutDraft;
  update: (changes: Partial<CheckoutDraft>) => void;
  onReview: () => void;
  invalid?: string;
  onClear: () => void;
};
const control =
  "mt-1 min-h-12 w-full min-w-0 rounded-xl border border-slate-300 px-3 text-base text-ink font-normal bg-white focus-visible:outline-2 focus-visible:outline-brand aria-invalid:border-red-600";
export function DeliveryForm({ user, value, draft, update, onReview, invalid, onClear }: Props) {
  const { language, t } = useLanguage();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!form.current) return;
    const field = form.current.elements.namedItem(invalid ?? "");
    (field instanceof HTMLElement
      ? field
      : (form.current.querySelector<HTMLElement>(":invalid") ?? form.current)
    ).focus();
  }, [invalid]);
  function change(patch: Partial<DeliveryDetails>) {
    const delivery = { ...value, ...patch };
    const deliveryAddress = deliveryLine(delivery);
    update({
      delivery,
      deliveryAddress,
      ...(draft.sameAddress ? { billingAddress: deliveryAddress } : {}),
    });
    if (invalid) onClear();
  }
  const labels = { province: t("province"), district: t("district"), city: t("city") };
  const prompts = {
    province: t("selectProvince"),
    district: t("selectDistrict"),
    city: t("selectCity"),
  };
  const choices = {
    province: getProvinces(),
    district: value.province ? getDistrictsForProvince(value.province) : [],
    city: value.district ? getCitiesForDistrict(value.district) : [],
  };
  const verified = user.phone_verified && user.phone && invalid !== "phone";
  return (
    <form
      ref={form}
      tabIndex={-1}
      className="mx-auto max-w-xl rounded-2xl bg-white p-4 sm:p-6 space-y-4 text-sm font-semibold"
      onSubmit={(event) => {
        event.preventDefault();
        if (!verified || !deliveryReady(value, user)) return;
        change({
          recipient_name: value.recipient_name.trim(),
          street_address: value.street_address.trim(),
        });
        onReview();
      }}
    >
      <div className="flex flex-wrap gap-2 justify-between rounded-xl bg-surface-subtle px-3 py-2 text-xs text-ink-muted [overflow-wrap:anywhere]">
        <span>
          {t("mobileNumber")} · {user.phone}
        </span>
        {user.email && <span>{user.email}</span>}
      </div>
      {!verified && <p role="alert">{t("checkoutPhoneRequired")}</p>}
      {invalid && invalid !== "phone" && (
        <p role="alert" className="text-red-700">
          {t("checkoutCorrectHighlighted")}
        </p>
      )}
      <label className="block">
        {t("deliveryRecipient")}
        <input
          className={control}
          name="recipient_name"
          required
          maxLength={120}
          autoComplete="shipping name"
          value={value.recipient_name}
          aria-invalid={
            invalid === "recipient_name" || (!!value.recipient_name && !value.recipient_name.trim())
          }
          onChange={(e) => change({ recipient_name: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(["province", "district", "city"] as const).map((field) => (
          <label className="min-w-0" key={field}>
            {labels[field]}
            <select
              className={control}
              name={field}
              required
              disabled={!choices[field].length}
              value={value[field]}
              aria-invalid={invalid === field}
              onChange={(e) =>
                change({
                  [field]: e.target.value,
                  ...(field === "province"
                    ? { district: "", city: "" }
                    : field === "district"
                      ? { city: "" }
                      : {}),
                })
              }
            >
              <option value="">{prompts[field]}</option>
              {choices[field].map((item) => (
                <option key={item.id} value={item.name_en}>
                  {(language === "si"
                    ? item.name_si
                    : language === "ta"
                      ? item.name_ta
                      : item.name_en) || item.name_en}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="min-w-0">
          {t("streetAddress")}
          <input
            className={control}
            required
            name="street_address"
            autoComplete="shipping street-address"
            maxLength={255}
            value={value.street_address}
            aria-invalid={
              invalid === "street_address" ||
              (!!value.street_address && !value.street_address.trim())
            }
            onChange={(e) => change({ street_address: e.target.value })}
          />
        </label>
      </div>
      {deliveryLine(value).length > 500 && (
        <p role="alert">{t("mediaDetailsFieldTooLong", { max: 500 })}</p>
      )}
      <label className="flex gap-3 min-h-11 items-center">
        <input
          className="size-5 accent-brand"
          type="checkbox"
          checked={draft.sameAddress}
          onChange={(e) =>
            update({
              sameAddress: e.target.checked,
              billingAddress: e.target.checked ? deliveryLine(value) : "",
            })
          }
        />
        {t("billingSameAsDelivery")}
      </label>
      {!draft.sameAddress && (
        <label className="block">
          {t("billingAddress")}
          <textarea
            required
            name="billing_address"
            className={control}
            value={draft.billingAddress}
            autoComplete="billing street-address"
            maxLength={500}
            onChange={(e) => update({ billingAddress: e.target.value })}
          />
        </label>
      )}
      <details>
        <summary className="cursor-pointer py-3">{t("addTradeDetails")}</summary>
        {(["business_name", "business_type"] as const).map((field) => (
          <label className="block mb-3" key={field}>
            {t(field === "business_name" ? "businessName" : "businessType")}
            <input
              className={control}
              name={field}
              maxLength={field === "business_name" ? 160 : 80}
              value={value[field] ?? ""}
              onChange={(event) => change({ [field]: event.target.value })}
            />
          </label>
        ))}
      </details>
      <label className="block">
        {t("deliveryInstructions")} ({t("optional")})
        <textarea
          name="notes"
          className={control}
          maxLength={1000}
          rows={2}
          value={draft.notes}
          onChange={(e) => update({ notes: e.target.value })}
        />
      </label>
      <label className="flex gap-3 min-h-11 items-center">
        <input
          className="size-5 shrink-0 accent-brand"
          type="checkbox"
          checked={value.save_for_future}
          onChange={(e) => change({ save_for_future: e.target.checked })}
        />
        {t("rememberDelivery")}
      </label>
      <button
        className="min-h-12 w-full rounded-xl bg-brand-btn text-white font-bold hover:bg-brand-dark disabled:opacity-50"
        disabled={
          !verified ||
          !deliveryReady(value, user) ||
          (!draft.sameAddress && !draft.billingAddress.trim())
        }
      >
        {t("reviewOrder")}
      </button>
    </form>
  );
}
