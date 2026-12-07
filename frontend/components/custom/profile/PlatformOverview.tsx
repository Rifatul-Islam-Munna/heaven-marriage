"use client";
import { useQueryWrapper } from "@/api-hooks/react-query-wrapper";
import { useCommonMutationApi } from "@/api-hooks/use-api-mutation";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

import Link from "next/link";
import { formatPremiumFee,premiumTotal, resolvePremiumSettings, type PremiumSettings } from "@/lib/premium-settings";
import VerifyContact from "./VerifyContact";
import { initiateCheckoutEvent } from "@/lib/google-tag-manager";
import { epsCheckoutUrl } from "@/lib/payment-checkout";
type Summary = {
  journey: {
    created: boolean;
    completed: boolean;
    submitted: boolean;
    approved: boolean;
    published: boolean;
  };
  completion: { percentage: number; remaining: string[]; nextStep: number };
  accountType: string;
  premiumService?:{stage?:string;startedAt?:string;expiresAt?:string;assistedAllowance?:number;assistedUsed?:number}|null;
  verificationStatus: string;
  biodataStatus: string;
  statusReason: string;
  profileViews: number;
  connections: {
    total: number;
    used: number;
    remaining: number;
    history: {
      id?: string;
      profileId: string;
      createdAt: string;
      status: string;
    }[];
    payments: {
      id: string;
      packageName: string;
      amount: number;
      status: string;
    }[];
  };
};
type Case = {
  id: string;
  kind: string;
  status: string;
  fee?: number;
  transactionReference?: string;
};
export default function PlatformOverview() {
  const { data } = useQueryWrapper<Summary>(
    ["platform-summary"],
    "/platform/summary",
    { refetchInterval: query => query.state.data?.connections.payments.some(payment => payment.status === 'pending') ? 15000 : false },
  );
  const { data: cases, refetch: refreshCases } = useQueryWrapper<Case[]>(
    ["my-service-requests"],
    "/platform/requests",
  );
  const { data: publicSettings, isLoading: publicSettingsLoading } = useQueryWrapper<{ premium?: PremiumSettings }>(
    ["public-settings"],
    "/public/settings",
  );
  const premium = resolvePremiumSettings(publicSettings?.premium);
  // Admin master switch: when off, members see no premium card or membership label at all.
  const showPremium = !publicSettingsLoading && premium.visible;
  const premiumCases = cases?.filter((item) => item.kind === "premium") ?? [];
  const apply = useCommonMutationApi({
    url: "/platform/request/premium",
    method: "POST",
    successMessage: "Premium request submitted",
    onSuccess: () => refreshCases(),
  });
  const checkout = useCommonMutationApi<{ paymentUrl: string }>({
    url: "/platform/premium/checkout",
    method: "POST",
    successMessage: "EPS payment started",
    onSuccess: async (payment) => {
      if (payment?.paymentUrl) {
        const url = epsCheckoutUrl(payment.paymentUrl);
        await initiateCheckoutEvent("premium").catch(() => {});
        window.location.assign(url.href);
      }
    },
  });
  if (!data) return null;
  return (
    <div className="space-y-5 mb-6">
      <VerifyContact />
      {/* Lifecycle & completion are shown once in BiodataProgressPanel above. */}
      {showPremium && (premium.enabled || premiumCases.length > 0 || data.accountType==='premium') && <Card data-premium-card data-premium-offer={data.accountType!=='premium'?'true':undefined}
        className="shadow-none border-blue-200 bg-gradient-to-br from-white via-white to-blue-50/60">
        <CardHeader>
          <CardTitle>{data.accountType==='premium'?'আপনার Premium সার্ভিসের অগ্রগতি':premium.title}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {premium.enabled && data.accountType!=='premium' && <>
          <p className="rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-[13px] font-medium text-blue-900">
            Premium সম্পূর্ণ ঐচ্ছিক। ফ্রি বায়োডাটা তৈরি করতে কোনো টাকা লাগে না।
          </p>
          <p className="text-[14px] leading-6 text-slate-800">{premium.summary}</p>
          <p className="text-sm font-semibold text-blue-900">
            মোট প্যাকেজ মূল্য: {formatPremiumFee(premiumTotal(premium))}
            <span className="ml-1 text-xs font-normal text-slate-600">(সার্ভিস {formatPremiumFee(premium.fee)} + চার্জ {formatPremiumFee(premium.serviceCharge)})</span>
          </p>
          <p className="text-sm text-slate-600">{premium.durationDays} days · {premium.assistedConnections} assisted connections · {premium.includedConnections} wallet connections included.</p>
          <Link className="text-pink-600 underline" href="/premium">
            {premium.detailsLabel}
          </Link>
          <div className="flex flex-wrap gap-2">
              <Button disabled={checkout.isPending}
                onClick={() => checkout.mutate({})}>
                {checkout.isPending ? 'পেমেন্ট চালু হচ্ছে…' : `EPS-এ ${formatPremiumFee(premiumTotal(premium))} পেমেন্ট করুন`}
              </Button>
              <Button variant="outline" disabled={apply.isPending || data.completion.percentage < 100}
                onClick={() => apply.mutate({})}>
                {premium.requestLabel}
              </Button>
            </div>
          {data.completion.percentage < 100 && <p className="text-xs font-medium text-amber-800">
            আপনি এখনই EPS দিয়ে Premium কিনতে পারবেন। বায়োডাটার বাকি তথ্য পরে সম্পূর্ণ করতে পারবেন।
          </p>}
          </>}
          {data.accountType==='premium' && data.premiumService && <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
            <p className="font-bold">Blue Premium Verified · {data.premiumService.stage || 'active'}</p>
            <p className="mt-1">Team assisted connections: {data.premiumService.assistedUsed||0} of {data.premiumService.assistedAllowance||0}</p>
            {data.premiumService.expiresAt && <p className="mt-1">Service expires: {new Date(data.premiumService.expiresAt).toLocaleDateString('en-BD')}</p>}
            <p className="mt-1 text-xs">A Premium badge shows active team service, not government identity verification.</p>
          </div>}
          {premiumCases.map((c) => (
            <div key={c.id} className="rounded border p-3 text-sm">
              <p>
                {c.kind} · {c.status}
              </p>
              {c.status === "payment_pending" && (
                <div className="space-y-2 mt-2">
                  <p>
                    {formatPremiumFee(c.fee ?? premiumTotal(premium))} পেমেন্টের আগে বিস্তারিত জানুন।
                    {premium.contactPhone && <> কল: <a href={'tel:' + premium.contactPhone} className="underline">{premium.contactPhone}</a></>}
                  </p>
                  <Button disabled={checkout.isPending || !premium.enabled}
                    onClick={() => checkout.mutate({})}>
                    EPS পেমেন্ট করুন
                  </Button>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>}
    </div>
  );
}
