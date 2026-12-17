# MárcIA Finance

Assistente financeira pessoal white-label com inteligência artificial. O assinante registra e consulta a vida financeira por voz, texto, foto ou WhatsApp; a MárcIA entende o contexto, pergunta apenas o que faltar e pede confirmação antes de salvar.

```text
voz / texto / foto / WhatsApp → entendimento → pergunta curta → confirmação → dashboard
```

## Modelo TurboSaaS

A MárcIA roda hoje em **GitHub + Supabase + Vercel**, sem depender da Lovable: código neste repositório, banco/autenticação/storage no Supabase, deploy na Vercel e IA OpenRouter Free gratuita via OpenRouter.

> Histórico: a distribuição para alunos já foi feita por Remix na Lovable (ver `MANUAL.md`, mantido como registro). O novo modelo de entrega de clones ainda depende de decisão do proprietário; até lá, não prometa Remix/clonagem automática ao aluno.

O fluxo de uma nova instalação é:

1. clonar este repositório e criar um projeto Supabase próprio, aplicando o schema/migrations;
2. configurar as variáveis de ambiente (`.env.example`) e fazer deploy na Vercel;
3. criar a primeira conta da instalação, que assume uma única vez o papel de proprietário e super admin;
4. voltar à TurboSaaS Academy para definir nome, logo, cores, público e oferta;
5. copiar o prompt de personalização e aplicar no código do clone (GitHub);
6. configurar planos, trial, créditos, Stripe e WhatsApp no painel Master;
7. publicar a versão de teste, conferir os fluxos reais e então lançar.

Um clone novo não leva usuários, dados financeiros, segredos, conexões, domínios ou estado de publicação da instalação original. Cada instalação é independente.

## Experiência do assinante

- **Início:** visão consolidada, saldo, entradas, saídas, projeção e leitura da MárcIA; o gráfico “Gastos por categoria” mostra todas as categorias, somando cartão, Pix e os demais meios juntos no mês selecionado, e um toque numa categoria abre o extrato detalhado dela;
- **Movimentações:** receitas, despesas, contas futuras, anexos e recorrências;
- **Contas e cartões:** saldos, limites, faturas e vencimentos;
- **Orçamentos:** limites por categoria com alertas de consumo;
- **Metas:** objetivo, prazo, progresso e valor mensal sugerido;
- **Relatórios:** tendências e explicações em linguagem simples;
- **MárcIA:** central de comando por voz ou texto;
- **WhatsApp financeiro:** acesso vinculado ao celular autorizado por código temporário;
- **PWA:** instalação na tela inicial e experiência responsiva.

A IA nunca deve salvar uma ação financeira silenciosamente. Quando faltarem dados relevantes, ela faz uma pergunta objetiva e só executa depois da confirmação do usuário. Se a categoria do gasto não estiver clara, ela pergunta em qual categoria colocar — e a categoria pode ser corrigida no cartão de confirmação ou criada na hora, antes de registrar.

## Painel do proprietário

O super admin configura o produto sem expor complexidade técnica ao assinante:

- marca e identidade do clone;
- planos, preços, recursos, trial e créditos de IA;
- empresas e assinaturas;
- Stripe integrado ou checkout externo;
- servidor Evolution e API Key do WhatsApp;
- diagnóstico de implantação e publicação.

Um crédito corresponde a uma resposta enviada pela IA. O painel controla a franquia do trial e dos planos, enquanto o assinante vê apenas saldo, validade e opção de ativação.

## Integrações

### WhatsApp

O proprietário configura uma vez o servidor Evolution em **Master → Integrações**. O assinante conecta o número da assistente pelo QR Code e vincula o próprio celular com um código temporário de oito dígitos. Apenas identidades autorizadas podem consultar ou alterar dados financeiros por WhatsApp.

### Stripe

O proprietário cadastra as credenciais no Master e associa cada plano a um `price_id`. Checkout, trial e webhooks são tratados pelo servidor. Links externos continuam disponíveis como alternativa.

### Calendário financeiro

Contas futuras e recorrências entram no calendário financeiro. O sistema avisa sobre vencimentos próximos e o assinante pode criar novos lembretes falando ou escrevendo para a MárcIA.

## Stack

- TanStack Start + Vite (configuração padrão, sem wrapper de plataforma);
- React 19 + TypeScript;
- Tailwind CSS + Radix/shadcn;
- Supabase para banco, autenticação e storage;
- Vercel para hospedagem/deploy;
- OpenRouter Free gratuito via OpenRouter para entendimento e organização financeira (50 chamadas/dia no total sem comprar créditos; chave gratuita salva no Master);
- Evolution API para WhatsApp;
- Stripe para assinaturas;
- service worker e Web App Manifest.

## Segurança e isolamento

- dados financeiros são isolados por empresa/conta com RLS;
- credenciais do proprietário são processadas apenas no servidor e armazenadas criptografadas;
- o navegador nunca recebe chaves secretas;
- o celular do WhatsApp precisa ser vinculado ao usuário correto;
- confirmações financeiras são explícitas;
- imagens de comprovantes ficam vinculadas à conta protegida;
- um clone novo não copia dados nem segredos da instalação original.

## Desenvolvimento

O código vive neste repositório GitHub e o deploy de produção é feito pela Vercel a partir do branch principal. Mudanças entram por branch + pull request revisado antes do merge.

```bash
bun install
bun run test:finance-rebuild
bun run test:clone-security
bunx tsc --noEmit
bun run build
```

## Checklist antes de liberar um clone

- instalação de origem sem usuários ou dados financeiros reais no clone;
- nenhum segredo versionado;
- primeira conta direcionada ao Master;
- marca e prompt de personalização revisados;
- planos, trial e créditos configurados;
- Stripe testado, quando usado;
- Evolution testado e QR Code disponível;
- cadastro, login, comando financeiro e isolamento validados;
- versão pública conferida no desktop e no celular;
- distribuição do clone liberada somente depois da validação final e da decisão do proprietário sobre o modelo de entrega.

Build, commit e status “publicado” não bastam: a URL servida e os fluxos relevantes precisam ser conferidos depois de cada deploy.
