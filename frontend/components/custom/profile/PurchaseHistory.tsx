"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Crown, ReceiptText, RotateCcw, Users, XCircle } from "lucide-react";
import { useQueryWrapper } from "@/api-hooks/react-query-wrapper";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

export type Purchase = {
  orderId: string; purpose: "connections" | "premium"; title: string;
  amount: number; currency: string; status: string; quantity: number;
  gateway?: string; gatewayMode?: string; paymentId?: string; transactionId?: string;
  createdAt?: string; paidAt?: string;
};
type HistoryPage = { data: Purchase[]; page: number; limit: number; totalItems: number; totalPages: number;
  hasNextPage: boolean; hasPreviousPage: boolean };
const statuses = {
  paid: { label: "Paid", icon: CheckCircle2, variant: "default" },
  pending: { label: "Pending", icon: Clock3, variant: "secondary" },
  pending_manual: { label: "Awaiting verification", icon: Clock3, variant: "secondary" },
  failed: { label: "Unsuccessful", icon: XCircle, variant: "destructive" },
  refunded: { label: "Refunded", icon: RotateCcw, variant: "outline" },
} as const;
function purchaseDate(value?: string) {
  const date = new Date(value || "");
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString("en-BD", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka",
  }) : "Date unavailable";
}

export function PurchaseCard({ purchase }: { purchase: Purchase }) {
  const status = statuses[purchase.status as keyof typeof statuses] || { label: "Unconfirmed", icon: Clock3, variant: "outline" as const };
  const Icon = purchase.purpose === "premium" ? Crown : Users;
  const StatusIcon = status.icon;
  const amount = new Intl.NumberFormat("en-BD", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(purchase.amount);
  const method = purchase.gateway === "eps" ? "EPS" : purchase.gateway === "zinipay" ? "ZiniPay"
    : purchase.paymentId?.startsWith("manual:") ? "Manual payment" : "Payment";
  const canCheck = ["pending", "failed"].includes(purchase.status) && ["eps", "zinipay"].includes(purchase.gateway || "");
  const checkUrl = `/payment/successfull?${new URLSearchParams({ order_id: purchase.orderId, purpose: purchase.purpose })}` as const;

  return <Card size="sm" data-purchase-card={purchase.orderId} className="h-full gap-4 shadow-none">
    <CardHeader>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-2"><Icon className="size-4" aria-hidden="true" />{purchase.purpose === "premium" ? "Premium" : "Connection package"}</span>
        <Badge variant={status.variant}><StatusIcon data-icon="inline-start" aria-hidden="true" />{status.label}</Badge>
      </div>
      <CardTitle><h2 className="break-words">{purchase.title || "Connection package"}</h2></CardTitle>
      <CardDescription className="flex flex-wrap items-center gap-2">{purchaseDate(purchase.createdAt)}{purchase.gatewayMode === "demo" && <Badge variant="outline">Demo</Badge>}</CardDescription>
    </CardHeader>
    <CardContent className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs text-muted-foreground">Order amount</p>
        <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{purchase.currency === "BDT" ? "৳" : purchase.currency + " "}{amount}</p>
      </div>
      <div className="text-right text-xs text-muted-foreground">
        {purchase.purpose === "connections" && <p className="mb-1 font-medium text-foreground">{purchase.quantity} {purchase.quantity === 1 ? "connection" : "connections"}</p>}
        <p>{method}</p>
      </div>
    </CardContent>
    <CardFooter className="mt-auto flex-col items-stretch gap-3 border-t">
      <dl className="grid min-w-0 gap-2 text-xs">
        <div><dt className="text-muted-foreground">Order ID</dt><dd className="mt-0.5 break-all font-mono">{purchase.orderId}</dd></div>
        {purchase.transactionId && <div><dt className="text-muted-foreground">Transaction reference</dt><dd className="mt-0.5 break-all font-mono">{purchase.transactionId}</dd></div>}
        {purchase.status === "paid" && purchase.paidAt && <div><dt className="text-muted-foreground">Paid on</dt><dd className="mt-0.5">{purchaseDate(purchase.paidAt)}</dd></div>}
      </dl>
      {canCheck && <Link href={checkUrl} className="inline-flex items-center justify-between gap-2 text-xs font-medium text-primary hover:underline">
        Check payment status <ArrowUpRight className="size-3.5" aria-hidden="true" />
      </Link>}
    </CardFooter>
  </Card>;
}

export default function PurchaseHistory() {
  const [page, setPage] = useState(1);
  const { data, isLoading, isFetching, error, refetch } = useQueryWrapper<HistoryPage>(
    ["member-purchase-history", page], "/platform/purchase-history?page=" + page + "&limit=6",
    { refetchInterval: query => query.state.data?.data.some(purchase => ["pending", "pending_manual"].includes(purchase.status)) ? 15000 : false },
  );
  return <Card aria-labelledby="purchase-history-title" className="gap-5 shadow-none">
    <CardHeader className="flex flex-col gap-3 sm:grid">
      <CardTitle><h1 id="purchase-history-title" className="flex items-center gap-2"><ReceiptText className="size-5 text-primary" aria-hidden="true" />Purchase history</h1></CardTitle>
      <CardDescription>Your connection packages and Premium purchases, all in one place.</CardDescription>
      <CardAction><Link href="/pricing" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Browse packages <ArrowUpRight className="size-3.5" aria-hidden="true" /></Link></CardAction>
    </CardHeader>
    <CardContent>
      {error ? <Alert variant="destructive"><XCircle /><AlertTitle>Couldn’t load purchase history</AlertTitle>
        <AlertDescription><p>Please try again.</p><Button variant="outline" size="sm" onClick={() => void refetch()}>Retry</Button></AlertDescription></Alert>
        : isLoading ? <div className="grid gap-4 md:grid-cols-2" aria-label="Loading purchase history" aria-busy="true">
          {[0, 1].map(item => <Skeleton key={item} className="h-60 rounded-xl" />)}
        </div> : !data?.data.length ? <Empty><EmptyHeader><EmptyMedia variant="icon"><ReceiptText /></EmptyMedia>
          <EmptyTitle>No purchases yet</EmptyTitle><EmptyDescription>Your payment details will appear here after you start a purchase.</EmptyDescription>
        </EmptyHeader></Empty> : <ul className="grid list-none gap-4 md:grid-cols-2" aria-label="Purchases">
          {data.data.map(purchase => <li key={purchase.purpose + ":" + purchase.orderId} className="min-w-0"><PurchaseCard purchase={purchase} /></li>)}
        </ul>}
    </CardContent>
    {!error && !!data?.totalItems && <CardFooter className="flex-wrap justify-between gap-3 border-t">
      <p className="text-xs text-muted-foreground" aria-live="polite">{(data.page - 1) * data.limit + 1}–{Math.min(data.page * data.limit, data.totalItems)} of {data.totalItems} purchases</p>
      <nav className="flex items-center gap-2" aria-label="Purchase history pages">
        <Button variant="outline" size="sm" disabled={!data.hasPreviousPage || isFetching} onClick={() => setPage(data.page - 1)}><ChevronLeft data-icon="inline-start" />Previous</Button>
        <span className="text-xs tabular-nums text-muted-foreground">{data.page} / {data.totalPages}</span>
        <Button variant="outline" size="sm" disabled={!data.hasNextPage || isFetching} onClick={() => setPage(data.page + 1)}>Next<ChevronRight data-icon="inline-end" /></Button>
      </nav>
    </CardFooter>}
  </Card>;
}
