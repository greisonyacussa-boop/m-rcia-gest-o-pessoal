import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { PasswordInput } from "@/components/password-input";
import { toast } from "sonner";
import { brandedRouteHead } from "@/config/brand";

export const Route = createFileRoute("/reset-senha")({
  ssr: false,
  head: brandedRouteHead("Definir nova senha"),
  component: Page,
});

function Page() {
  const navigate = useNavigate();
  const [pwd, setPwd] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState<boolean | null>(null);

  useEffect(() => {
    // Supabase coloca tokens no hash; getSession garante hidratação.
    // Sem sessão, o link expirou ou já foi usado: avisa em vez de travar.
    void supabase.auth.getSession().then(({ data }) => setReady(!!data.session));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pwd.length < 8) return toast.error("Senha precisa ter pelo menos 8 caracteres.");
    if (pwd !== confirm) return toast.error("As senhas não conferem. Digite a mesma senha nos dois campos.");
    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password: pwd });
    setLoading(false);
    if (error)
      return toast.error("Não foi possível atualizar a senha. Peça um novo link e tente de novo.");
    toast.success("Senha atualizada!");
    navigate({ to: "/app/inicio", replace: true });
  }

  return (
    <div className="min-h-screen grid place-items-center p-4 bg-gradient-to-br from-primary/10 via-background to-background">
      <Card className="w-full max-w-md p-6">
        <h1 className="text-xl font-bold mb-1">Nova senha</h1>
        <p className="text-sm text-muted-foreground mb-4">
          {ready === null
            ? "Validando link…"
            : ready
              ? "Defina sua nova senha."
              : "Este link expirou ou já foi usado."}
        </p>
        {ready === false ? (
          <div className="space-y-3 text-center">
            <Button asChild className="w-full h-11">
              <Link to="/esqueci-senha">Pedir novo link de recuperação</Link>
            </Button>
            <Link to="/entrar" className="block text-sm text-muted-foreground hover:underline">
              Voltar para o login
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="reset-pwd">Nova senha</Label>
              <PasswordInput
                id="reset-pwd"
                autoComplete="new-password"
                value={pwd}
                onChange={(e) => setPwd(e.target.value)}
                required
                disabled={!ready}
                className="h-11"
                placeholder="Pelo menos 8 caracteres"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reset-pwd-confirm">Confirme a nova senha</Label>
              <PasswordInput
                id="reset-pwd-confirm"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                disabled={!ready}
                className="h-11"
                placeholder="Digite a senha de novo"
              />
            </div>
            <Button type="submit" disabled={loading || !ready} className="w-full h-11">
              {loading ? "Salvando…" : "Atualizar senha"}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
