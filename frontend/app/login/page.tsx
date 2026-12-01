import { redirect } from "next/navigation";

// La entrada se mudo a /entrar; esto mantiene vivos los enlaces viejos.
export default function LoginRedirect() {
  redirect("/entrar");
}
