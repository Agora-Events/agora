import AsyncStorage from '@react-native-async-storage/async-storage';

export interface CheckoutDraft {
  eventId: string;
  tierId: string;
  quantity: number;
}

function draftStorageKey(eventId: string, accountId: string): string {
  return `agora.checkout.draft.v1.${encodeURIComponent(accountId)}.${encodeURIComponent(eventId)}`;
}

export async function loadCheckoutDraft(
  eventId: string,
  accountId: string
): Promise<CheckoutDraft | null> {
  const raw = await AsyncStorage.getItem(draftStorageKey(eventId, accountId));
  if (!raw) return null;

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    await AsyncStorage.removeItem(draftStorageKey(eventId, accountId));
    throw new Error('The saved selection was invalid and has been cleared.');
  }
  if (
    !value ||
    typeof value !== 'object' ||
    !('eventId' in value) ||
    !('tierId' in value) ||
    !('quantity' in value) ||
    value.eventId !== eventId ||
    typeof value.tierId !== 'string' ||
    typeof value.quantity !== 'number' ||
    !Number.isInteger(value.quantity) ||
    value.quantity < 1
  ) {
    await AsyncStorage.removeItem(draftStorageKey(eventId, accountId));
    return null;
  }

  return {
    eventId,
    tierId: value.tierId,
    quantity: value.quantity,
  };
}

export async function saveCheckoutDraft(accountId: string, draft: CheckoutDraft): Promise<void> {
  await AsyncStorage.setItem(draftStorageKey(draft.eventId, accountId), JSON.stringify(draft));
}

export async function clearCheckoutDraft(eventId: string, accountId: string): Promise<void> {
  await AsyncStorage.removeItem(draftStorageKey(eventId, accountId));
}
