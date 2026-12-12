import type {PremiumSettings} from './premium-settings';

export type PremiumStage='onboarding'|'preferences'|'shortlisting'|'connecting'|'completed'|'paused';
export const PREMIUM_STAGES:readonly PremiumStage[]=[
  'onboarding','preferences','shortlisting','connecting','completed','paused',
] as const;
export function premiumEntitlement(settings:PremiumSettings,at=new Date(),source:'eps'|'bkash'|'zinipay'|'admin'='eps') {
  return {
    source,stage:'onboarding' as PremiumStage,startedAt:at,
    expiresAt:new Date(at.getTime()+settings.durationDays*86400000),
    assistedAllowance:settings.assistedConnections,assistedUsed:0,
    includedConnections:settings.includedConnections,
    baseFee:settings.fee,serviceCharge:settings.serviceCharge,
    updatedAt:at,adminNotes:'',
  };
}
export function premiumIsActive(user:{isSubscriber?:boolean;premiumService?:{expiresAt?:Date|string}}):boolean {
  if(!user?.isSubscriber)return false;
  if(!user.premiumService?.expiresAt)return true; // Legacy members have no expiry.
  const date=new Date(user.premiumService.expiresAt);
  return Number.isFinite(date.getTime()) && date.getTime()>Date.now();
}

/** Keep included wallet credits in the same atomic write as the new Premium term. */
export function premiumActivationUpdate(service:ReturnType<typeof premiumEntitlement>,grantId:string) {
  return {
    $set:{isSubscriber:true,premiumService:service},
    ...(service.includedConnections>0 ? {
      $inc:{numberOfConnections:service.includedConnections},
      $push:{connectionGrants:{
        id:grantId,quantity:service.includedConnections,used:0,status:'active',
        source:'premium',createdAt:service.startedAt,expiresAt:service.expiresAt,
      }},
    } : {}),
  };
}

/** Compare the saved term so concurrent admin activations cannot double-grant. */
export function premiumActivationFilter(member:{isSubscriber?:boolean;premiumService?:unknown}) {
  return {
    isSubscriber:member.isSubscriber===undefined ? {$exists:false} : member.isSubscriber,
    premiumService:member.premiumService===undefined ? {$exists:false} : member.premiumService,
  };
}

export function premiumNeedsNewTerm(member:{premiumService?:{expiresAt?:Date|string}}):boolean {
  if(!member.premiumService)return true;
  if(!member.premiumService.expiresAt)return false;
  const expiry=new Date(member.premiumService.expiresAt).getTime();
  return !Number.isFinite(expiry)||expiry<=Date.now();
}
