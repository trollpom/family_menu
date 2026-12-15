import { GuestStart } from './account-ui';
import { accountsEnabled } from '../lib/accounts';
import { getChatGPTUser, requireChatGPTUser } from './chatgpt-auth';
import { getState } from '../lib/service';
import ShoppingApp from './shopping-app';
export const dynamic = 'force-dynamic';
export default async function Home() {
  const user = accountsEnabled() ? await getChatGPTUser() : await requireChatGPTUser('/');
  if (!user) return <GuestStart/>;
  return <ShoppingApp initial={await getState(user)} />;
}
