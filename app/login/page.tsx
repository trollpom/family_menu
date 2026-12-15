import { AccountPage } from "../account-ui";
import { accountsEnabled } from "../../lib/accounts";
import { env } from "cloudflare:workers";
import { redirect } from "next/navigation";
import { getChatGPTUser } from "../chatgpt-auth";
import { netlifyAuthConfigured } from "../../lib/netlify-auth";

export const dynamic = "force-dynamic";
export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (env.APP_RUNTIME !== "netlify") redirect("/");
  const user = await getChatGPTUser();
  if (accountsEnabled()) {
    if(user && user.role!=='guest') redirect("/");
    return <AccountPage isGuest={user?.role==='guest'} />;
  }
  if (user) redirect("/");
  const configured = netlifyAuthConfigured(), { error } = await searchParams;
  return <main className="login">
    <section>
      <img className="cover-art" alt="" src="/kitchen/pasta-table.webp" />
      <h1>Семейное <em>меню</em></h1>
      {!configured ? <p role="alert">Вход ещё не настроен. В параметрах среды Netlify добавьте APP_PASSWORD (от 16 символов) и APP_SESSION_SECRET (от 32 символов), затем повторите деплой.</p> :
        <form action="/api/session" method="post">
          <label htmlFor="password">Пароль
            <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={500} />
          </label>
          {error && <p role="alert">Не удалось войти. Проверьте пароль и попробуйте снова.</p>}
          <button type="submit" className="primary">Войти</button>
        </form>}
    </section>
  </main>;
}
