import { sqlClient } from "@/lib/db";
import { getPaymentDetails, getSeasonRates } from "@/lib/season-billing";
import { formatMinor } from "@/lib/format-money";
import { PaymentDetailsForm, RatesForm } from "@/app/admin/accounts/billing-admin";
import { PaymentReminderSettings } from "./reminder-settings";
import { Panel } from "./ui";

/** Admin ▸ Payments ▸ Settings: where players pay, prices (super-admin) and the billing schedule. */
export async function SettingsSection({ seasonId, canConfigureRules }: { seasonId: number; canConfigureRules: boolean }) {
  const [rates, details, settings] = await Promise.all([
    getSeasonRates(seasonId),
    getPaymentDetails(seasonId),
    sqlClient.query("SELECT key,value FROM app_settings WHERE key IN ('payment_reminder_interval_days','payment_monthly_draft_day')"),
  ]);
  const setting = (key: string, fallback: number) => Number(settings.find((s) => s.key === key)?.value ?? fallback);

  return (
    <>
      <Panel title="Where players pay" subtitle="Shown on every bill with a copy button and QR code.">
        <PaymentDetailsForm seasonId={seasonId} details={details} />
      </Panel>

      {rates ? (
        <Panel title="Prices" subtitle={canConfigureRules ? undefined : "Only a super-admin can change prices."}>
          {canConfigureRules ? (
            <RatesForm seasonId={seasonId} rates={rates} />
          ) : (
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              {[
                ["Pitch per Sunday", formatMinor(rates.dayRateMinor)],
                ["Non-core player", formatMinor(rates.guestRateMinor)],
                ["MultiSport credit", formatMinor(rates.multisportCreditMinor)],
                ["Extra 30 min", formatMinor(rates.extensionCostMinor)],
                ["Bills due on day", String(rates.paymentDueDay)],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-neutral-500">{label}</dt>
                  <dd className="font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </Panel>
      ) : null}

      <Panel title="Bills & reminders">
        <PaymentReminderSettings
          days={setting("payment_reminder_interval_days", 7)}
          draftDay={setting("payment_monthly_draft_day", 25)}
        />
      </Panel>
    </>
  );
}
