import { AI_SETUP_PROVIDERS, namingService } from "../../../shared/settings/aiProviders";

/** Where the balance of a model ChalkLee guides teachers to is topped up: that service's own site. */
export interface TopUpPlace { label: string; url: string }

export function topUpPlace(provider?: string): TopUpPlace | undefined {
  const guided = provider ? AI_SETUP_PROVIDERS.find(item => item.places.some(place => place.provider === provider)) : undefined;
  return guided && { label: namingService(`去${guided.label}充值`), url: guided.consoleUrl };
}

/** Whether a run stopped because the model's balance or quota ran out, which only topping up puts right. */
export const outOfBalance = (service?: string) => !!service && /余额|额度/.test(service);
