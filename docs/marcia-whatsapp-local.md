# WhatsApp pessoal da MárcIA — Evolution local

Modo opcional para uma conta, desligado por padrão. Não configure a URL localhost
no servidor Vercel nem abra portas do PC. O worker inicia conexões HTTPS para
a MárcIA e acessa a Evolution somente em 127.0.0.1. Não altera UltraViews,
UltraGestor, Telegram, Meta ou o canal QR central. Se o canal central estiver
ativo, o modo local recusa processamento.

## 1. Pré-requisitos
- Windows/WSL Ubuntu, Evolution API v2 existente, Python 3 e ffmpeg.
- Um número separado para o bot e o número pessoal que pode enviar mensagens.
- A conta correspondente precisa ter o recurso existente de automações.
- O cliente WhatsApp vinculado via Evolution/Baileys não é a API oficial; há
  risco de desconexão ou bloqueio pela plataforma.
- Use apenas provedores de IA gratuitos, com contas sem cobrança habilitada.
  Não há contratação automática de IA; o worker usa a lógica financeira existente.

## 2. Configuração segura, uma vez
Na página /app/conexao, enquanto o canal central estiver desconectado, copie o
ID da conta. No projeto MárciA na Vercel, configure **Production**:

- MARCIA_LOCAL_WHATSAPP_COMPANY_ID: ID da conta.
- MARCIA_LOCAL_WHATSAPP_ALLOWED_PHONE: telefone pessoal somente dígitos com DDI/DDD.
- MARCIA_LOCAL_WHATSAPP_BOT_PHONE: telefone separado do bot, também com DDI/DDD.
- MARCIA_LOCAL_WHATSAPP_TOKEN: valor aleatório longo, marcado como Secret.
  Gere no Ubuntu com `python3 -c 'import secrets; print(secrets.token_urlsafe(48))'`.
  Guarde localmente; nunca envie a chave no chat.

Após salvar as quatro variáveis, redeploy da versão que contém o worker.
A configuração não indica que o PC está online.

## 3. Instalação no WSL
```bash
mkdir -p ~/marcia-worker
cd ~/marcia-worker
curl -fsSL https://marcia.ultraviews.com.br/marcia-whatsapp-worker.py -o marcia-whatsapp-worker.py
python3 marcia-whatsapp-worker.py --setup
python3 marcia-whatsapp-worker.py --pair
python3 marcia-whatsapp-worker.py --check
```
Abra a imagem QR no Windows a partir do caminho mostrado ou use o Manager da
Evolution e selecione **MarciaFinance**. Não use a sessão UltraViews ou UltraGestor.
O check verifica a instância e as credenciais; não envia mensagem.

## 4. Áudio offline (opcional)
Instale ffmpeg (se ausente), Python venv e Vosk. Baixe o modelo português pequeno
em https://alphacephei.com/vosk/models e descompacte. Exemplo:
```bash
sudo apt install ffmpeg python3-venv
cd ~/marcia-worker
python3 -m venv .venv
.venv/bin/pip install vosk==0.3.45
.venv/bin/python marcia-whatsapp-worker.py --setup
```
Informe o caminho absoluto da pasta do modelo ao configurar. Se o modelo ou
ffmpeg não estiverem disponíveis, o bot pede texto/foto em vez de inventar
uma transcrição. Áudio limitado a 120 segundos. Fotos são lidas com a IA da
MárcIA, texto e aprendizado usam as rotinas existentes.

## 5. Teste e ativação
Execute `python3 marcia-whatsapp-worker.py --run` (ou `.venv/bin/python` se
instalou Vosk). Na página /app/conexao, gere o código VINCULAR e envie do
telefone pessoal ao bot. Comece com uma consulta; depois teste texto, áudio
curto e comprovante. Não confirme lançamentos fictícios. Registros reais
seguem a confirmação e aprendizado da MárcIA.

O worker ignora grupos, mensagens próprias, remetentes não autorizados e
mensagens anteriores à inicialização. A identificação do bot é verificada a
cada ciclo. IDs processados ficam em SQLite local e no índice único do banco.
A resposta pode se perder se a conexão cair depois da gravação; confira o
painel antes de repetir. Não há garantia de recuperar mensagens fora da janela
de polling (até 30 páginas). Se o WhatsApp exigir novo QR, execute --pair.
O PC precisa permanecer ligado com WSL, Docker e worker em execução.

## 6. Inicialização automática (depois do teste)
Crie ~/.config/systemd/user/marcia-whatsapp.service:
```ini
[Unit]
Description=MárcIA WhatsApp local
After=network-online.target

[Service]
ExecStart=%h/marcia-worker/.venv/bin/python %h/marcia-worker/marcia-whatsapp-worker.py --run
Restart=always
RestartSec=15

[Install]
WantedBy=default.target
```
Se não criou venv, troque o executável por /usr/bin/python3. Depois:
```bash
systemctl --user daemon-reload
systemctl --user enable --now marcia-whatsapp.service
sudo loginctl enable-linger "$USER"
systemctl --user status marcia-whatsapp.service
```
No Agendador de Tarefas do Windows, inicie a distribuição WSL Ubuntu-24.04 ao
entrar no Windows (não crie segunda cópia do worker). Para parar o worker:
`systemctl --user stop marcia-whatsapp.service`.

Para revogar, desvincule o celular no app e pare o serviço. Para desativar
completamente, remova o token da Vercel e republique. Não apague instâncias
já usadas por outras aplicações.
