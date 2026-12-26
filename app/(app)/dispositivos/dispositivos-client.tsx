"use client";

import { Bot, Copy, Watch } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";

import { approvePairing, issueToken, revokeDevice } from "@/app/actions/device.actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";

interface DeviceRow {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
}

const date = (iso: string) => new Date(iso).toLocaleDateString("pt-BR");

export function DispositivosClient({
  initialCode,
  connectorUrl,
  devices,
  agentTokens,
  connectorTokens,
}: {
  initialCode: string;
  connectorUrl: string;
  devices: readonly DeviceRow[];
  agentTokens: readonly DeviceRow[];
  connectorTokens: readonly DeviceRow[];
}) {
  const router = useRouter();
  const [code, setCode] = React.useState(initialCode);
  const [pending, startTransition] = React.useTransition();

  function handlePair(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await approvePairing({ userCode: code });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`${result.deviceName} pareado. Ele entra sozinho em alguns segundos.`);
      setCode("");
      router.replace("/dispositivos");
    });
  }

  function handleRevoke(device: DeviceRow) {
    startTransition(async () => {
      const result = await revokeDevice({ id: device.id });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`${device.name} perdeu o acesso.`);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Parear relógio</CardTitle>
          <p className="text-fg-muted text-xs">
            Abra o app no relógio e digite o código que aparece nele.
          </p>
        </CardHeader>
        <CardContent>
          <form className="flex items-end gap-2" onSubmit={handlePair}>
            <Field label="Código" className="flex-1">
              <Input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="K7QM-4TXP"
                autoCapitalize="characters"
                autoComplete="off"
                className="tabular tracking-widest uppercase"
              />
            </Field>
            <Button type="submit" variant="primary" size="touch" disabled={pending || !code.trim()}>
              Confirmar
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Relógios com acesso</CardTitle>
          <p className="text-fg-muted text-xs">
            O acesso expira depois de 90 dias sem uso. Revogue o que você não usa mais.
          </p>
        </CardHeader>
        <CardContent className="flex flex-col gap-1 px-2">
          {devices.length === 0 ? (
            <p className="text-fg-muted px-2 py-6 text-center text-sm">Nenhum relógio pareado.</p>
          ) : (
            devices.map((device) => (
              <div key={device.id} className="flex items-center gap-3 px-2 py-2">
                <Watch className="text-fg-muted size-5 shrink-0" aria-hidden />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm font-semibold">{device.name}</span>
                  <span className="text-fg-muted text-xs">
                    Pareado em {date(device.createdAt)} · usado em {date(device.lastUsedAt)} ·
                    expira em {date(device.expiresAt)}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  disabled={pending}
                  onClick={() => handleRevoke(device)}
                >
                  Revogar
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <TokenCard
        kind="CONNECTOR"
        title="Claude (conversas)"
        description="Conecta o plano a qualquer conversa com o Claude: perguntar, lançar gastos por print, corrigir e apagar. Este token lê e altera o plano inteiro. Não mande para ninguém."
        copyHint="Copie agora — ele não aparece de novo. Em claude.ai → Configurações → Conectores → Adicionar conector personalizado, use a URL abaixo e cole o token como API key, em Authorization: Bearer."
        replaceWarning="Gerar outro token desliga o atual. Você vai precisar remover o conector no Claude e adicionar de novo com o novo token."
        tokens={connectorTokens}
        pending={pending}
        onRevoke={handleRevoke}
      >
        <CopyRow label="URL do conector" value={connectorUrl} />
      </TokenCard>

      <TokenCard
        kind="AGENT"
        title="Rotina do Claude"
        description="No dia 28 a rotina confere os lançamentos com o PicPay; no dia 2, testa ajustes no motor. O resultado vira sugestões no Resumo, para você aplicar ou recusar. O token dela lê tudo, mas não muda o plano."
        copyHint="Copie agora — ele não aparece de novo. Cadastre como API credential do ambiente da rotina, em claude.ai/code."
        replaceWarning="Gerar outro token desliga o atual. A rotina só volta a funcionar com o novo."
        tokens={agentTokens}
        pending={pending}
        onRevoke={handleRevoke}
      />
    </div>
  );
}

async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success("Copiado.");
  } catch {
    toast.error("Não deu para copiar. Selecione o texto e copie à mão.");
  }
}

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-fg-muted text-xs">{label}</span>
        <code className="tabular text-xs break-all">{value}</code>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        aria-label={`Copiar ${label}`}
        onClick={() => copy(value)}
      >
        <Copy />
      </Button>
    </div>
  );
}

/** Um token que você gera aqui e cola em outro lugar. Só aparece uma vez. */
function TokenCard({
  kind,
  title,
  description,
  copyHint,
  replaceWarning,
  tokens,
  pending,
  onRevoke,
  children,
}: {
  kind: "AGENT" | "CONNECTOR";
  title: string;
  description: string;
  copyHint: string;
  replaceWarning: string;
  tokens: readonly DeviceRow[];
  pending: boolean;
  onRevoke: (device: DeviceRow) => void;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [issued, setIssued] = React.useState<string | null>(null);
  const [issuing, startTransition] = React.useTransition();

  function handleIssue() {
    if (tokens.length > 0 && !window.confirm(replaceWarning)) return;
    startTransition(async () => {
      const result = await issueToken({ kind });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setIssued(result.token);
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <p className="text-fg-muted text-xs">{description}</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {issued ? (
          <div className="border-brand bg-brand-tint rounded-control flex flex-col gap-2 border p-3">
            <span className="text-xs font-semibold">{copyHint}</span>
            <CopyRow label="Token" value={issued} />
          </div>
        ) : null}

        {children}

        {tokens.map((device) => (
          <div key={device.id} className="flex items-center gap-3">
            <Bot className="text-fg-muted size-5 shrink-0" aria-hidden />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-semibold">{device.name}</span>
              <span className="text-fg-muted text-xs">
                Gerado em {date(device.createdAt)} · usado em {date(device.lastUsedAt)} · expira em{" "}
                {date(device.expiresAt)}
              </span>
            </div>
            <Button
              type="button"
              variant="subtle"
              size="sm"
              disabled={pending || issuing}
              onClick={() => onRevoke(device)}
            >
              Revogar
            </Button>
          </div>
        ))}

        <Button
          type="button"
          variant={tokens.length > 0 ? "secondary" : "primary"}
          size="touch"
          disabled={pending || issuing}
          onClick={handleIssue}
        >
          {tokens.length > 0 ? "Gerar outro token" : "Gerar token"}
        </Button>
      </CardContent>
    </Card>
  );
}
