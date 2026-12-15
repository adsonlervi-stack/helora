// Central de ajuda (/ajuda): artigos passo a passo com prints reais das telas.
// Texto: **negrito** para nomes de botões e menus. Blocos de cada seção:
//   { p: "parágrafo" } · { steps: ["passo", …] } · { img: "arquivo", alt: "descrição" }
//   { tip: "dica" } · { warn: "atenção" } · { note: "observação" }
export const HELP_UPDATED = "15/12/2026";
const IMG = (f) => `/ajuda-img/${f}.webp`; // fora de /ajuda para não brigar com a rota da página

export const HELP_CATEGORIES = [
  { id: "primeiros-passos", title: "Primeiros passos", icon: "rocket", desc: "Deixe a sua empresa pronta para atender: WhatsApp, equipe e setores." },
  { id: "conversas", title: "Conversas", icon: "chat", desc: "Atenda, transfira e encerre conversas no dia a dia." },
  { id: "pipeline-crm", title: "Pipeline e CRM", icon: "kanban", desc: "Acompanhe negócios do primeiro contato até a venda, com funis, atividades e automações." }
];

export const HELP_ARTICLES = [
  // ───────────────────────────── PRIMEIROS PASSOS ─────────────────────────────
  {
    slug: "conhecendo-o-helora", cat: "primeiros-passos",
    title: "Conhecendo o Helora",
    summary: "Um passeio rápido pelo menu e pelas telas principais.",
    intro: "O Helora junta num só lugar as conversas do WhatsApp, do Instagram e do Facebook da sua empresa, o CRM de vendas e a equipe de atendimento. Veja onde fica cada coisa.",
    sections: [
      { id: "menu", title: "O menu lateral", blocks: [
        { p: "Todas as áreas do sistema ficam no menu do lado esquerdo. Passe o mouse sobre um ícone para ver o nome." },
        { img: IMG("menu"), alt: "Menu lateral do Helora destacado na tela Início" },
        { list: [
          "**Início**: resumo do dia, atalhos e últimas conversas.",
          "**Conversas**: onde a equipe atende os clientes.",
          "**Painel**: números do atendimento e metas.",
          "**CRM**: funis de venda com os negócios de cada cliente.",
          "**Contatos**: a agenda da empresa.",
          "**Canais**: os números de WhatsApp, Instagram e Facebook conectados.",
          "**Config.**: equipe, setores, respostas prontas e demais ajustes."
        ] },
        { note: "O atendente vê só as áreas que o gestor liberou para ele. Se faltar alguma, fale com o gestor da sua empresa." }
      ] },
      { id: "inicio", title: "A tela Início", blocks: [
        { p: "É a primeira tela depois do login. Nela você encontra os **Acessos rápidos** (novo negócio, novo contato, nova conversa e importar planilha), os últimos negócios e as últimas conversas." },
        { img: IMG("inicio"), alt: "Tela Início com acessos rápidos, últimos negócios e últimas conversas" }
      ] },
      { id: "ajuda", title: "Onde pedir ajuda", blocks: [
        { p: "No fim do menu, clique em **Ajuda**. Ali você abre esta central ou fala direto com o suporte do Helora pelo chat." },
        { tip: "No celular, a Ajuda fica em **Mais** (os três pontinhos), na barra de baixo." }
      ] }
    ],
    related: ["como-conectar-o-whatsapp", "como-cadastrar-usuarios", "entendendo-a-tela-de-conversas"]
  },
  {
    slug: "como-conectar-o-whatsapp", cat: "primeiros-passos",
    title: "Como conectar o WhatsApp",
    summary: "Ligue o número da empresa ao Helora lendo um QR Code no celular.",
    intro: "Para as mensagens chegarem no Helora, o número de WhatsApp da empresa precisa estar conectado. Leva menos de um minuto e é igual a usar o WhatsApp Web.",
    before: [
      "Tenha em mãos o celular com o WhatsApp da empresa, com internet.",
      "Só o **Gestor** da empresa consegue adicionar canais.",
      "Funciona com WhatsApp comum e WhatsApp Business."
    ],
    sections: [
      { id: "criar", title: "1. Crie o canal", blocks: [
        { steps: ["No menu lateral, clique em **Canais**.", "No canto superior direito, clique em **Adicionar canal**."] },
        { img: IMG("canais-adicionar"), alt: "Botão Adicionar canal destacado na tela Canais" },
        { steps: ["Escolha **WhatsApp (QR Code)**."] },
        { img: IMG("canais-menu"), alt: "Menu Adicionar novo canal com a opção WhatsApp (QR Code) destacada" },
        { steps: [
          "Em **Apelido**, dê um nome para o número. Ex.: Comercial.",
          "Em **Setor**, escolha para onde vão as conversas novas desse número. Se deixar **Sem setor (Pendentes)**, elas caem na fila geral.",
          "Clique em **Criar canal**."
        ] },
        { img: IMG("canais-novo"), alt: "Janela Novo canal com os campos Plataforma, Tipo, Apelido e Setor" }
      ] },
      { id: "ligacoes", title: "2. Escolha o que fazer com as ligações", blocks: [
        { p: "Logo depois, o Helora pergunta se esse número vai receber ligações." },
        { list: [
          "**Sim, deixar ativadas**: as ligações tocam normalmente no celular.",
          "**Não, recusar ligações**: o Helora recusa a chamada sozinho e, se você quiser, manda uma mensagem automática para quem ligou."
        ] },
        { img: IMG("canais-ligacoes"), alt: "Janela Ligações no WhatsApp com as opções de aceitar ou recusar" },
        { steps: ["Escolha a opção e clique em **Salvar**. Se preferir decidir depois, clique em **Agora não**."] }
      ] },
      { id: "qr", title: "3. Leia o QR Code com o celular", blocks: [
        { steps: [
          "Abra o WhatsApp no celular.",
          "Toque em **Aparelhos conectados** → **Conectar um aparelho**.",
          "Aponte a câmera para o QR Code que aparece no Helora."
        ] },
        { img: IMG("canais-qr"), alt: "Janela Conectar WhatsApp mostrando o QR Code e os passos" },
        { p: "Em poucos segundos aparece **Conectado** com o número. Pronto: as mensagens desse número já chegam em **Conversas**." },
        { tip: "No iPhone, **Aparelhos conectados** fica em **Configurações**. No Android, nos três pontinhos do canto de cima." }
      ] },
      { id: "codigo", title: "Sem câmera? Conecte com código", blocks: [
        { p: "Se não der para ler o QR Code (por exemplo, você está longe do computador), use o código pelo número:" },
        { steps: [
          "Na janela de conexão, clique em **Código pelo número**.",
          "Digite o número do WhatsApp com DDI e DDD, só números. Ex.: 5584999998888.",
          "Clique em **Gerar código**.",
          "No celular: **Aparelhos conectados** → **Conectar um aparelho** → **Conectar com número de telefone**, e digite o código que apareceu."
        ] }
      ] },
      { id: "conferir", title: "Como saber se está conectado", blocks: [
        { p: "Na tela **Canais**, cada número aparece num cartão. Verde com **Conexão estabelecida** quer dizer que está tudo certo." },
        { img: IMG("canais-conectado"), alt: "Cartão do canal com o status Conexão estabelecida" },
        { warn: "Se o cartão mostrar **Desconectado**, clique em **Conectar** e leia o QR Code de novo. Isso acontece quando alguém desconecta o aparelho pelo celular ou o celular fica muitos dias sem internet." }
      ] },
      { id: "historico", title: "Trazer as conversas antigas", blocks: [
        { p: "Quer ver no Helora as conversas que já existiam no WhatsApp? No cartão do canal, clique em **Importar histórico**. O número continua conectado e as mensagens dos últimos 15 dias entram aos poucos, sem notificar ninguém e sem acionar o robô." }
      ] }
    ],
    closing: "Pronto! Agora cadastre a sua equipe para dividir os atendimentos.",
    related: ["como-cadastrar-usuarios", "como-criar-setores", "entendendo-a-tela-de-conversas"]
  },
  {
    slug: "como-cadastrar-usuarios", cat: "primeiros-passos",
    title: "Como cadastrar usuários da equipe",
    summary: "Dê acesso ao Helora para atendentes e gestores.",
    intro: "Cada pessoa da equipe entra no Helora com o próprio login. Assim você sabe quem atendeu cada cliente e controla o que cada um vê.",
    before: ["Só o **Gestor** consegue cadastrar e editar usuários.", "Crie os setores antes, se for separar a equipe por setor. Veja [Como criar setores](como-criar-setores)."],
    sections: [
      { id: "abrir", title: "1. Abra a Equipe", blocks: [
        { steps: ["No menu lateral, clique em **Config.**.", "Clique em **Equipe & Permissões**.", "Clique em **Novo usuário**."] },
        { img: IMG("equipe"), alt: "Tela Equipe com o botão Novo usuário destacado" }
      ] },
      { id: "dados", title: "2. Preencha os dados", blocks: [
        { list: [
          "**Nome**: como a pessoa aparece para a equipe e, com a assinatura ligada, para o cliente.",
          "**E-mail de login**: o e-mail que ela vai usar para entrar.",
          "**Senha**: opcional. Com senha, a pessoa já entra direto. Sem senha, ela recebe um convite por e-mail para criar a própria.",
          "**Papel**: **Atendente** vê só os setores dele; **Gestor** vê tudo e administra a empresa."
        ] },
        { img: IMG("equipe-novo"), alt: "Janela Novo usuário com os campos Nome, E-mail de login, Senha e Papel" }
      ] },
      { id: "permissoes", title: "3. Escolha o que o atendente vê", blocks: [
        { p: "Para atendentes, aparece o bloco **O que ele vê**. Clique para marcar:" },
        { list: [
          "**Canais**: os números que ele atende. Nenhum marcado = vê todos.",
          "**Setores**: as filas dele. Ele vê os atendimentos desses setores e os que forem passados para ele.",
          "**Grupos de WhatsApp**: só os grupos marcados aparecem para ele."
        ] },
        { steps: ["Clique em **Criar usuário**."] },
        { tip: "Dá para mudar tudo isso depois: na lista da equipe, clique em **Editar** ao lado do nome." }
      ] }
    ],
    closing: "A pessoa já pode entrar em app1.heloracrm.com.br com o e-mail cadastrado.",
    related: ["como-criar-setores", "como-transferir-uma-conversa", "conhecendo-o-helora"]
  },
  {
    slug: "como-criar-setores", cat: "primeiros-passos",
    title: "Como criar setores",
    summary: "Separe o atendimento em filas: Comercial, Financeiro, Suporte…",
    intro: "Setores são as filas de atendimento. Com eles, cada conversa vai para o time certo e o atendente vê só o que é do setor dele.",
    sections: [
      { id: "criar", title: "1. Crie os setores", blocks: [
        { steps: ["No menu lateral, clique em **Config.**.", "Clique em **Setores**.", "Digite o nome do setor e clique em **Adicionar**. Repita para cada um."] },
        { img: IMG("setores"), alt: "Tela Setores com o campo Nome do setor e a lista de setores" },
        { p: "Ao lado de cada setor você pode definir **Horário/ausência**, mudar o nome (lápis), desativar (olho) ou excluir (lixeira)." }
      ] },
      { id: "ligar", title: "2. Ligue os setores à equipe e aos canais", blocks: [
        { list: [
          "Em **Equipe & Permissões**, marque em cada atendente os setores dele.",
          "Em **Canais**, no lápis do cartão, escolha o setor que recebe as conversas novas daquele número.",
          "Se você usa um fluxo com menu (ex.: \"1 - Comercial, 2 - Financeiro\"), cada opção pode mandar a conversa para um setor."
        ] },
        { tip: "Conversas que chegam sem setor ficam em **Pendentes**, esperando alguém assumir." }
      ] }
    ],
    related: ["como-cadastrar-usuarios", "como-transferir-uma-conversa", "como-conectar-o-whatsapp"]
  },

  // ───────────────────────────── CONVERSAS ─────────────────────────────
  {
    slug: "entendendo-a-tela-de-conversas", cat: "conversas",
    title: "Entendendo a tela de Conversas",
    summary: "Abas, busca e filtros para achar qualquer atendimento.",
    intro: "Em **Conversas** a equipe atende todos os canais num lugar só. À esquerda fica a lista; à direita, a conversa aberta.",
    sections: [
      { id: "abas", title: "As abas da lista", blocks: [
        { img: IMG("conversas"), alt: "Tela Conversas com a lista à esquerda e uma conversa aberta" },
        { list: [
          "**Ativos**: conversas abertas que estão com você.",
          "**Pendentes**: conversas sem atendente: o robô está respondendo ou o cliente espera alguém assumir.",
          "**Grupos**: os grupos de WhatsApp que você pode ver.",
          "**Fechados** (em •••): atendimentos encerrados."
        ] },
        { p: "O número ao lado de cada aba mostra quantas conversas há nela. Em **Grupos**, mostra quantos grupos têm mensagem não lida." },
        { tip: "Gestor: ligue **Ver atendimentos de todos** para ver as conversas da equipe inteira, não só as suas." }
      ] },
      { id: "lista", title: "Fixar, marcar como não lida e ordenar", blocks: [
        { steps: [
          "Clique com o botão direito numa conversa da lista (ou na setinha que aparece ao passar o mouse).",
          "Escolha **Fixar conversa** para ela ficar sempre no topo, ou **Marcar como não lida** para lembrar de voltar nela."
        ] },
        { note: "A conversa fixada é só sua: cada pessoa da equipe fixa as dela." },
        { p: "Acima da lista, escolha a ordem: **Recentes primeiro**, **Esperando há mais tempo** (quem está sem resposta há mais tempo aparece primeiro), **Antigas primeiro**, **Não lidas primeiro** ou **Nome (A–Z)**." }
      ] },
      { id: "canais", title: "Mais de um número de WhatsApp", blocks: [
        { p: "Se a empresa tem mais de um número, cada número tem a sua conversa com o cliente, mesmo que seja a mesma pessoa. Assim o histórico do Comercial não se mistura com o do Financeiro, por exemplo." },
        { p: "A etiqueta do canal aparece em cada conversa da lista quando a empresa tem mais de um canal." },
        { note: "O gestor escolhe, em **Config.** → **Equipe**, quais canais e quais grupos cada pessoa enxerga. Quem não vê o canal também não recebe a notificação dele." }
      ] },
      { id: "busca", title: "Buscar e filtrar", blocks: [
        { steps: [
          "No campo **Buscar nome, número ou mensagem**, digite o que procura.",
          "Para filtrar por setor ou etiqueta, clique no ícone de filtros ao lado da busca e escolha."
        ] },
        { img: IMG("conversas-filtros"), alt: "Busca e filtros de setor e etiqueta abertos na lista de conversas" }
      ] },
      { id: "cabecalho", title: "O topo da conversa", blocks: [
        { p: "No topo da conversa aberta ficam o nome do cliente, o número, o setor e quem está atendendo. Ao lado ficam as ações:" },
        { img: IMG("conversa-topo"), alt: "Topo da conversa com os botões Assumir, Transferir e encerrar" },
        { p: "Em telas menores os botões aparecem só com o ícone. Passe o mouse em cima para ver o nome." },
        { list: [
          "Mãozinha (**Assumir**): passa a conversa para você.",
          "Duas setas (**Transferir**): manda para outro setor ou atendente.",
          "Seta para trás (**Devolver para Pendentes**): tira você do atendimento e devolve para a fila.",
          "Folha com seta (**Exportar conversa**): gera o relatório da conversa.",
          "Sininho: silencia a conversa (sem som e sem notificação).",
          "Envelope: marca como não lida.",
          "✓ (**Encerrar atendimento**): finaliza o atendimento.",
          "Robô e fone (**Bot / Atendente**): escolhe quem responde, o robô ou a equipe.",
          "Último ícone: abre e fecha os dados do cliente ao lado."
        ] }
      ] }
    ],
    related: ["como-assumir-e-encerrar-um-atendimento", "como-transferir-uma-conversa", "como-enviar-audio-foto-e-arquivo"]
  },
  {
    slug: "como-assumir-e-encerrar-um-atendimento", cat: "conversas",
    title: "Como assumir e encerrar um atendimento",
    summary: "Pegue uma conversa da fila, atenda e finalize.",
    intro: "Todo atendimento tem um responsável. Quando você assume, a conversa vai para a sua aba **Ativos** e o robô para de responder.",
    sections: [
      { id: "assumir", title: "1. Assuma a conversa", blocks: [
        { steps: ["Em **Conversas**, abra a aba **Pendentes**.", "Clique na conversa.", "No topo, clique em **Assumir** (o botão azul com a mãozinha)."] },
        { img: IMG("conversa-assumir"), alt: "Botão Assumir destacado no topo da conversa" },
        { note: "Se você responder uma conversa pendente direto pelo campo de mensagem, ela também passa a ser sua." }
      ] },
      { id: "atender", title: "2. Atenda", blocks: [
        { steps: ["Escreva no campo **Mensagem** e aperte **Enter** para enviar.", "Para pular linha sem enviar, use **Shift + Enter**."] },
        { tip: "Com a **assinatura** ligada, o cliente vê seu nome antes da mensagem. Ligue ou desligue no ícone de caneta ao lado do campo." }
      ] },
      { id: "encerrar", title: "3. Encerre", blocks: [
        { steps: ["Terminou? No topo da conversa, clique no **✓** (**Encerrar atendimento**)."] },
        { img: IMG("conversa-encerrar"), alt: "Botão Encerrar atendimento destacado no topo da conversa" },
        { p: "A conversa vai para **Fechados**. Se o cliente mandar mensagem de novo, ela reabre como um novo atendimento (e passa pelo robô, se a empresa usar um)." },
        { note: "Exceções: se **você** mandar mensagem numa conversa fechada, ela reabre com você, sem robô. E se a equipe falou com o cliente depois de encerrar (nas últimas 48 h), a resposta dele volta direto para a equipe, não para o robô. Foto, áudio ou arquivo sem texto também reabrem a conversa em **Pendentes**." }
      ] },
      { id: "outros", title: "Outras ações", blocks: [
        { list: [
          "**Devolver para Pendentes** (seta para trás): você sai do atendimento e a conversa volta para a fila do setor.",
          "**Reabrir**: em uma conversa fechada, volta a deixá-la aberta.",
          "**Bot / Atendente**: devolve a conversa para o robô ou tira o robô de vez."
        ] }
      ] }
    ],
    related: ["como-transferir-uma-conversa", "entendendo-a-tela-de-conversas", "como-usar-respostas-prontas"]
  },
  {
    slug: "como-transferir-uma-conversa", cat: "conversas",
    title: "Como transferir uma conversa",
    summary: "Passe o atendimento para outro setor ou outra pessoa, com um recado.",
    intro: "Quando o cliente precisa de outro time, transfira a conversa. Quem recebe vê o histórico inteiro e o seu recado.",
    sections: [
      { id: "transferir", title: "Passo a passo", blocks: [
        { steps: ["Abra a conversa.", "No topo, clique em **Transferir** (o ícone de duas setas)."] },
        { img: IMG("conversa-transferir-btn"), alt: "Botão Transferir destacado no topo da conversa" },
        { steps: [
          "Em **Setor**, escolha o setor de destino.",
          "Em **Atendente**, escolha a pessoa, ou deixe **Deixar em Pendentes para o setor assumir** para quem estiver livre pegar.",
          "Se quiser, escreva uma **Observação para quem vai receber**. Ex.: cliente quer cotação de seguro auto, já mandou a CNH.",
          "Clique em **Transferir**."
        ] },
        { img: IMG("conversa-transferir"), alt: "Janela Transferir atendimento com Setor, Atendente e Observação" },
        { tip: "Na lista de atendentes, a bolinha verde mostra quem está online agora. Quem está com a bolinha cinza (ausente) pode demorar para ver." }
      ] }
    ],
    related: ["como-assumir-e-encerrar-um-atendimento", "como-criar-setores", "entendendo-a-tela-de-conversas"]
  },
  {
    slug: "como-enviar-audio-foto-e-arquivo", cat: "conversas",
    title: "Como enviar áudio, foto e arquivo",
    summary: "Anexe arquivos, grave áudios e mande localização ou contato.",
    intro: "Tudo o que você manda pelo WhatsApp do celular também dá para mandar pelo Helora.",
    sections: [
      { id: "anexar", title: "Foto, vídeo ou documento", blocks: [
        { steps: ["Na conversa, clique no **clipe** (**Anexar**) à esquerda do campo de mensagem.", "Escolha **Foto, vídeo ou arquivo** e selecione no computador.", "Escreva uma legenda, se quiser, e envie."] },
        { tip: "Mais rápido: **arraste o arquivo** do computador para dentro da conversa, ou cole um print com **Ctrl + V** (**Cmd + V** no Mac). Abre a prévia para você conferir antes de enviar." },
        { img: IMG("conversa-anexar"), alt: "Menu de anexos aberto com as opções Foto, vídeo ou arquivo, Contato, Localização, Figurinha e Agendar mensagem" }
      ] },
      { id: "audio", title: "Áudio", blocks: [
        { steps: ["Clique no **microfone** à direita do campo de mensagem e fale.", "Para enviar, clique no botão de enviar. Para desistir, clique em **Descartar**."] },
        { note: "O áudio chega para o cliente como áudio de voz do WhatsApp, igual ao gravado no celular." },
        { p: "Para ouvir um áudio recebido, clique no play. Arraste a barra para pular um trecho e clique em **1x** para ouvir em **1,5x** ou **2x**. O Helora lembra a velocidade que você escolheu." }
      ] },
      { id: "outros", title: "Contato, localização, figurinha e agendamento", blocks: [
        { p: "No mesmo menu do clipe você encontra:" },
        { list: [
          "**Contato**: envia um contato da sua agenda.",
          "**Localização**: cole o link do Google Maps ou as coordenadas.",
          "**Figurinha**: envia uma figurinha.",
          "**Agendar mensagem**: escolhe dia e hora para a mensagem sair sozinha. Pode ser um envio único ou repetir todo mês ou a cada X dias."
        ] },
        { p: "Links nas mensagens são clicáveis e abrem numa nova guia." }
      ] },
      { id: "lembrete", title: "Lembrete para você mesmo (nota interna agendada)", blocks: [
        { p: "Quer voltar a falar com o cliente num dia certo? Agende um lembrete. Ele **não vai para o cliente**." },
        { steps: [
          "Na conversa, abra o clipe e clique em **Agendar mensagem**.",
          "No topo da janela, escolha **Nota interna (lembrete)**.",
          "Escreva o que precisa fazer. Ex.: ligar e confirmar o pagamento.",
          "Escolha o dia e a hora (pode repetir todo mês ou a cada X dias) e clique em **Agendar lembrete**."
        ] },
        { p: "Na hora marcada, a conversa reabre atribuída a você, aparece como não lida, com a nota dentro dela, e você recebe uma notificação." }
      ] },
      { id: "grupos", title: "Marcar pessoas nos grupos", blocks: [
        { steps: [
          "Num grupo, digite **@** no campo de mensagem.",
          "Escolha a pessoa na lista (continue digitando o nome para filtrar) ou **@todos** para avisar o grupo inteiro.",
          "Envie. A pessoa recebe a marcação no WhatsApp, igual a quando você marca pelo celular."
        ] },
        { note: "O nome aparece para quem já falou no grupo. Quem nunca falou aparece pelo número, ou como **Sem nome** quando o WhatsApp esconde o número." }
      ] }
    ],
    related: ["como-usar-respostas-prontas", "como-assumir-e-encerrar-um-atendimento", "entendendo-a-tela-de-conversas"]
  },
  {
    slug: "como-usar-respostas-prontas", cat: "conversas",
    title: "Como usar respostas prontas",
    summary: "Mensagens salvas que você chama digitando uma barra (/).",
    intro: "Respostas prontas poupam tempo nas perguntas que se repetem: horário de funcionamento, documentos necessários, chave PIX…",
    sections: [
      { id: "usar", title: "Usar no chat", blocks: [
        { steps: ["No campo de mensagem, digite **/**.", "Continue digitando para filtrar (ex.: /horario) ou clique na resposta da lista.", "O texto entra no campo. Ajuste se precisar e envie."] },
        { img: IMG("conversa-respostas"), alt: "Lista de respostas prontas aberta acima do campo de mensagem" },
        { tip: "Escreva **{nome}** no texto da resposta e o Helora troca pelo primeiro nome do cliente na hora de usar." }
      ] },
      { id: "criar", title: "Criar uma resposta pronta", blocks: [
        { steps: [
          "No menu lateral, clique em **Config.** → **Respostas prontas**.",
          "Em **atalho**, digite a palavra que vai chamar a resposta. Ex.: horario.",
          "Escreva o texto completo da resposta.",
          "Clique em **Adicionar**."
        ] },
        { img: IMG("respostas-prontas"), alt: "Tela Respostas prontas com os campos atalho e texto" },
        { note: "O gestor escolhe se a resposta é da equipe toda ou só dele. As respostas que o atendente cria são só dele." }
      ] }
    ],
    related: ["como-enviar-audio-foto-e-arquivo", "como-assumir-e-encerrar-um-atendimento", "entendendo-a-tela-de-conversas"]
  },
  {
    slug: "como-iniciar-uma-nova-conversa", cat: "conversas",
    title: "Como iniciar uma nova conversa",
    summary: "Mande a primeira mensagem para um cliente pelo Helora.",
    intro: "Além de responder, você pode puxar conversa com um cliente: um retorno, uma proposta, um lembrete.",
    sections: [
      { id: "nova", title: "Passo a passo", blocks: [
        { steps: ["Em **Conversas**, clique no ícone de lápis ao lado do título (**Nova conversa**)."] },
        { img: IMG("nova-conversa-btn"), alt: "Botão Nova conversa destacado no topo da lista" },
        { steps: [
          "Busque o cliente nos contatos ou digite o número com DDI e DDD. Ex.: 5584999998888.",
          "Escolha o **Setor** e, se a empresa tiver mais de um número, por qual número enviar.",
          "Escreva a **Primeira mensagem** e envie."
        ] },
        { img: IMG("nova-conversa"), alt: "Janela Nova conversa com contato, setor e primeira mensagem" },
        { tip: "Se já existir conversa com esse número, o Helora abre a mesma conversa, sem duplicar." }
      ] }
    ],
    related: ["entendendo-a-tela-de-conversas", "como-usar-respostas-prontas", "como-enviar-audio-foto-e-arquivo"]
  },
  // ───────────────────────────── PIPELINE E CRM ─────────────────────────────
  {
    slug: "pipeline-ou-crm", cat: "pipeline-crm",
    title: "Pipeline ou CRM: qual usar",
    summary: "A diferença entre os dois e como cada conversa vira um negócio.",
    intro: "O Helora tem duas formas de acompanhar vendas. O **Pipeline** é simples e ligado ao atendimento. O **CRM** é completo: vários funis, atividades, automações, empresas e relatórios.",
    sections: [
      { id: "diferenca", title: "A diferença", blocks: [
        { list: [
          "**Pipeline**: um quadro com as etapas Novo, Qualificado, Em negociação, Cliente e Perdido. Bom para quem só quer saber em que pé está cada cliente.",
          "**CRM**: funis do seu jeito (pré-vendas, vendas, renovação…), com valor, produtos, campos próprios, tarefas, agenda, automações, apólices e relatórios."
        ] },
        { note: "Quando o CRM está liberado para a empresa, o menu mostra só o **CRM**: o Pipeline simples sai do menu para não duplicar o trabalho." }
      ] },
      { id: "conversa", title: "Ligar a conversa a um negócio", blocks: [
        { steps: [
          "Abra a conversa e, se o painel do cliente estiver fechado, clique no último ícone do topo.",
          "No bloco **Funil**, escolha **Pipeline** ou **CRM**.",
          "No Pipeline, escolha a **Etapa**. No CRM, escolha o funil: o Helora cria o card do cliente já ligado à conversa.",
          "Depois disso, o painel mostra a etapa, o valor e o dono. Clique em **Abrir card** para ver tudo."
        ] },
        { tip: "Do card do CRM, **Ver conversa no WhatsApp** leva de volta para a conversa do cliente." }
      ] }
    ],
    related: ["como-usar-o-pipeline", "conhecendo-o-crm", "como-trabalhar-um-negocio-no-crm"]
  },
  {
    slug: "como-usar-o-pipeline", cat: "pipeline-crm",
    title: "Como usar o Pipeline",
    summary: "Crie negócios, mova entre etapas e marque ganho ou perdido.",
    intro: "O **Pipeline** é um quadro em colunas. Cada cartão é um negócio, e cada coluna é uma etapa da venda.",
    sections: [
      { id: "criar", title: "1. Crie um negócio", blocks: [
        { steps: [
          "No menu lateral, clique em **Pipeline**.",
          "Clique em **Criar negócio**.",
          "Preencha o **Título** (ex.: Plano empresarial), o **Valor estimado** (opcional), a **Etapa inicial** e o **Dono do negócio**.",
          "Clique em **Salvar**."
        ] },
        { tip: "Também dá para criar o negócio de dentro da conversa, no painel do cliente." }
      ] },
      { id: "mover", title: "2. Mova pelas etapas", blocks: [
        { steps: ["Arraste o cartão para a próxima coluna conforme a venda avança.", "Para fechar, use **Marcar como Ganho** ou **Marcar como Perdido** no cartão. No perdido, dá para escrever o motivo."] }
      ] },
      { id: "detalhe", title: "3. Acompanhe o negócio", blocks: [
        { p: "Clique no cartão para abrir os detalhes: dono, **tempo parado nesta etapa**, a **conversa vinculada** e o **histórico**. Em **Adicionar uma nota**, registre o que aconteceu." }
      ] },
      { id: "colunas", title: "Ajustar as colunas", blocks: [
        { list: ["Renomeie, mude a cor ou a ordem das colunas pelos botões no topo de cada uma.", "Para excluir uma coluna, mova antes os negócios que estão nela.", "Use **Buscar negócio** e o filtro **Todos os donos** para achar um negócio rápido."] }
      ] }
    ],
    related: ["pipeline-ou-crm", "conhecendo-o-crm"]
  },
  {
    slug: "conhecendo-o-crm", cat: "pipeline-crm",
    title: "Conhecendo o CRM",
    summary: "Onde fica cada coisa: funis, atividades, lista, empresas e o menu de opções.",
    intro: "No menu lateral, clique em **CRM**. A tela abre no funil, com uma coluna por etapa e um card por negócio.",
    sections: [
      { id: "topo", title: "A barra do topo", blocks: [
        { list: [
          "**Nome do funil**: clique de novo para trocar de funil ou ver **Todos os funis** juntos.",
          "**Atividades**: ligações, reuniões e tarefas de todos os negócios. O número vermelho mostra as que vencem hoje ou estão atrasadas.",
          "**Lista**: os mesmos negócios em tabela.",
          "**Empresas**: o cadastro de empresas e pessoas (clientes).",
          "**Mais**: **Reagendados**, **Arquivados**, **Contatos**, **Produtos** e **Tags**.",
          "**Clientes**: abre a lista de clientes ao lado do funil.",
          "**Buscar negócio, cliente ou telefone** e o ícone de **Filtros** (responsável, situação, tag e os campos do funil)."
        ] }
      ] },
      { id: "opcoes", title: "O menu ⋯ (Mais opções)", blocks: [
        { list: [
          "**Nova coluna**, **Automações**, **Modelo de atividades** e **Campos** (só gestor).",
          "**Importar planilha** e **Relatório em planilha (Excel)**.",
          "**Mostrar soma das colunas**: mostra o valor total de cada etapa.",
          "**Baixar CRM (com anexos)**: um .zip com uma pasta por cliente (só gestor).",
          "**Apagar este funil** (só gestor, quando há mais de um)."
        ] }
      ] },
      { id: "mais", title: "O botão +", blocks: [
        { p: "O **+** no canto direito cria **uma empresa**, **uma pessoa** ou **um negócio**, e também tem atalhos para **Importar** e **Exportar**." }
      ] },
      { id: "card", title: "O que aparece no card", blocks: [
        { p: "Nome do negócio, cliente, valor, responsável, tags e até 4 campos escolhidos pelo gestor. Ícones mostram anexos, tarefas do checklist e vigência vencida. Os atalhos **Ligar**, **Abrir conversa** e **E-mail** ficam no próprio card." }
      ] }
    ],
    related: ["como-criar-e-configurar-um-funil", "como-cadastrar-negocios-e-clientes", "como-trabalhar-um-negocio-no-crm"]
  },
  {
    slug: "como-criar-e-configurar-um-funil", cat: "pipeline-crm",
    title: "Como criar e configurar um funil",
    summary: "Monte as etapas, os campos e a soma de valores do seu processo de venda.",
    intro: "Cada funil é um processo: pré-vendas, vendas, pós-venda, renovação… O gestor cria quantos precisar.",
    before: ["Só o gestor cria e muda funis, colunas, campos e automações."],
    sections: [
      { id: "criar", title: "1. Crie o funil", blocks: [
        { steps: [
          "No CRM, clique no nome do funil (no topo) e em **+ Novo funil**.",
          "Escolha um modelo pronto (por tipo de empresa) ou comece do zero. Dá para ajustar tudo depois.",
          "Dê um **Nome do funil** e clique em **Criar funil**."
        ] }
      ] },
      { id: "colunas", title: "2. Ajuste as colunas (etapas)", blocks: [
        { steps: [
          "No menu ⋯, clique em **Nova coluna**, dê um nome (ex.: Qualificação) e escolha a cor.",
          "Para editar ou excluir, use os botões no topo da coluna. As setas mudam a ordem."
        ] },
        { tip: "Uma coluna pode ter automações: elas rodam sempre que um card entra nela. Veja [Automações e modelo de atividades](automacoes-do-crm)." }
      ] },
      { id: "campos", title: "3. Crie os campos do seu negócio", blocks: [
        { steps: [
          "No menu ⋯, clique em **Campos**.",
          "Clique em **Adicionar campo**, dê o nome (ex.: Apólice, Placa, Vigência) e escolha o tipo: texto, número, valor, data, lista…",
          "Marque **No card** para o campo aparecer na frente do card (até 4).",
          "Arraste para mudar a ordem e clique em **Salvar**."
        ] },
        { list: [
          "Campo de lista: **Permitir escrever outra** deixa digitar uma opção que não está na lista. **Etiqueta no topo do card** mostra o valor como etiqueta.",
          "Campo de data: **Contagem de vencimento** mostra quantos dias faltam, e **Lembrete automático por esta data** avisa a equipe.",
          "Seguros: **Usar lista completa de seguradoras, ramos e produtos** preenche as opções prontas."
        ] }
      ] }
    ],
    related: ["conhecendo-o-crm", "automacoes-do-crm", "como-cadastrar-negocios-e-clientes"]
  },
  {
    slug: "como-cadastrar-negocios-e-clientes", cat: "pipeline-crm",
    title: "Como cadastrar negócios, empresas e pessoas",
    summary: "Um por um, pela conversa ou importando uma planilha.",
    intro: "No CRM, o **negócio** é a oportunidade de venda (o card). A **empresa** ou **pessoa** é o cliente, que pode ter vários negócios ao longo do tempo.",
    sections: [
      { id: "negocio", title: "Cadastrar um negócio", blocks: [
        { steps: [
          "Clique no **+** e em **Adicionar um negócio** (ou em **Adicionar negócio** no fim de uma coluna).",
          "Em **Quem é o cliente?**, busque por CPF, CNPJ, nome ou telefone. Se não existir, clique em **Cadastrar cliente novo**.",
          "Preencha **Funil**, **Etapa**, **Responsável** e **Valor**.",
          "Complete o contato (**WhatsApp**, **E-mail**, **Origem**), os campos do funil, produtos, tags e anotações.",
          "Clique em **Salvar**."
        ] },
        { tip: "Na mesma janela dá para já criar uma tarefa (**Gerar tarefa**) ou **Agendar reunião / call**." }
      ] },
      { id: "cliente", title: "Cadastrar uma empresa ou pessoa", blocks: [
        { steps: ["Clique no **+** e escolha **Adicionar uma empresa** ou **Adicionar uma pessoa**.", "Preencha nome (ou razão social), telefone, e-mail, origem, endereço e o que mais tiver.", "Salve. Depois é só criar negócios para ela."] },
        { p: "Em **Empresas**, filtre por responsável, origem ou situação (**Com negócio em andamento**, **Nunca teve negócio**, **Já fechou negócio**…), ordene e escolha as colunas." }
      ] },
      { id: "importar", title: "Importar uma planilha", blocks: [
        { steps: [
          "No menu ⋯ (ou no **+**), clique em **Importar planilha**.",
          "Clique em **Escolher arquivo** e envie um Excel ou CSV com os títulos na primeira linha.",
          "Confira as **Colunas da planilha**: o Helora liga cada coluna ao campo certo. Troque o que estiver errado ou marque **Não importar**.",
          "Escolha o **Responsável** e a etapa de destino e confirme."
        ] },
        { note: "Os cards entram no funil que está aberto. Para importar em outro, troque de funil antes." }
      ] },
      { id: "conversa", title: "Pela conversa", blocks: [
        { p: "No painel do cliente, em **Funil** → **CRM**, escolha o funil. O card nasce ligado à conversa. Veja [Pipeline ou CRM](pipeline-ou-crm)." }
      ] }
    ],
    related: ["como-trabalhar-um-negocio-no-crm", "conhecendo-o-crm", "relatorios-e-exportacao-do-crm"]
  },
  {
    slug: "como-trabalhar-um-negocio-no-crm", cat: "pipeline-crm",
    title: "Como trabalhar um negócio no CRM",
    summary: "Do primeiro contato ao ganho: ações, checklist, histórico, anexos e reagendamento.",
    intro: "Clique em qualquer card para abrir o negócio. Tudo o que acontece com o cliente fica registrado ali.",
    sections: [
      { id: "mover", title: "1. Mova pelas etapas", blocks: [
        { p: "Arraste o card para a próxima coluna. Se a coluna tiver automações, elas rodam na hora (mensagem, tarefa, troca de responsável…)." }
      ] },
      { id: "acoes", title: "2. Fale com o cliente", blocks: [
        { p: "Em **Ações**, no topo do negócio:" },
        { list: [
          "**Enviar WhatsApp**: escolha o número da empresa, use um modelo (as variáveis como {nome} são trocadas sozinhas) e envie, com anexo se quiser.",
          "**Enviar e-mail**, **Fazer ligação** e **Gerar proposta**.",
          "**Ver conversa no WhatsApp**: abre a conversa do cliente no Helora."
        ] }
      ] },
      { id: "atividades", title: "3. Agende as próximas atividades", blocks: [
        { steps: [
          "Na área de atividades, escolha o tipo: **Nota**, **E-mail**, **Ligação**, **WhatsApp**, **Proposta**, **Reunião**, **Visita** ou **Tarefa** (o gestor pode criar outros tipos em **Novo tipo**).",
          "Defina **Responsáveis**, **Prazo** e **Horário**.",
          "Em reuniões, ligue **Lembretes** para o cliente receber aviso no WhatsApp 1 dia e 1 hora antes. **Horários livres** mostra quando a agenda está vaga.",
          "Clique em **Agendar** ou **Criar tarefa**."
        ] },
        { p: "As **Atividades pendentes** aparecem no topo do negócio. Clique para editar ou em **Finalizar** quando terminar." }
      ] },
      { id: "checklist", title: "4. Checklist, anotações e anexos", blocks: [
        { list: [
          "**Checklist**: itens como pedir documentos e enviar cotação. Marque conforme for fazendo.",
          "**Histórico**: escreva o que foi feito e o próximo passo e clique em **Salvar anotação**. Dá para fixar uma anotação no topo.",
          "**Anexos**: arraste arquivos (apólice, proposta, documentos) para dentro do negócio."
        ] }
      ] },
      { id: "fechar", title: "5. Feche: ganho ou perdido", blocks: [
        { p: "No topo do negócio, clique em **Ganho** ou **Perdido**. Se mudar de ideia, use **Reabrir**." }
      ] },
      { id: "mais", title: "Reagendar, arquivar e excluir", blocks: [
        { list: [
          "**Reagendar contato** (no menu ⋯ do negócio): o card some do funil e volta como cliente novo na data escolhida. Bom para \"me liga daqui a 3 meses\". Os reagendados ficam em **Mais** → **Reagendados**.",
          "**Arquivar card**: tira do funil sem apagar. Fica em **Mais** → **Arquivados**.",
          "**Excluir negócio**: apaga de vez."
        ] },
        { tip: "**Ver cliente** mostra todos os negócios, o histórico, as apólices e as pessoas daquele cliente." }
      ] }
    ],
    related: ["atividades-e-agenda-do-crm", "automacoes-do-crm", "apolices-e-cobrancas"]
  },
  {
    slug: "atividades-e-agenda-do-crm", cat: "pipeline-crm",
    title: "Atividades e agenda",
    summary: "Veja as tarefas e reuniões de todos os negócios e ligue o Google Agenda.",
    intro: "Em **Atividades** ficam todas as ligações, reuniões, visitas e tarefas da equipe, de todos os negócios.",
    sections: [
      { id: "ver", title: "Ver o que tem para hoje", blocks: [
        { steps: [
          "No CRM, clique em **Atividades**. O número vermelho mostra o que vence hoje ou já está atrasado.",
          "Escolha **Listagem** ou **Calendário** e filtre por responsável.",
          "Clique numa atividade para editar ou em **Finalizar** quando terminar. Cobranças têm o botão **Enviar cobrança**."
        ] }
      ] },
      { id: "google", title: "Google Agenda e Meet", blocks: [
        { steps: [
          "Ao agendar, clique em **Conectar Google Agenda** (só na primeira vez).",
          "Marque **Salvar no Google Agenda** e, se quiser, **Criar link do Google Meet** e **Enviar convite ao e-mail do lead**."
        ] },
        { p: "Em **Avisar o cliente**, escolha mandar no WhatsApp, por e-mail (.ics) e os lembretes 1 dia e 1 hora antes." }
      ] }
    ],
    related: ["como-trabalhar-um-negocio-no-crm", "automacoes-do-crm"]
  },
  {
    slug: "automacoes-do-crm", cat: "pipeline-crm",
    title: "Automações e modelo de atividades",
    summary: "Faça o CRM trabalhar sozinho: mensagens, tarefas e mudanças automáticas.",
    intro: "Uma automação é uma regra: **quando** algo acontece, o Helora **faz** as ações sozinho. Cada funil tem as suas.",
    before: ["Só o gestor cria automações e o modelo de atividades."],
    sections: [
      { id: "criar", title: "1. Crie a automação", blocks: [
        { steps: [
          "No menu ⋯ do funil, clique em **Automações**.",
          "Comece por um dos **Modelos prontos** (ex.: Boas-vindas para lead novo, Cobrar card parado, Ganhou: pedir indicação) ou clique em **Nova automação**.",
          "Dê um nome e escolha o gatilho (**Quando**).",
          "Se quiser, adicione uma **Condição** (ex.: o campo Ramo é igual a Auto).",
          "Adicione uma ou mais **Ações** e salve."
        ] }
      ] },
      { id: "gatilhos", title: "Gatilhos disponíveis", blocks: [
        { list: [
          "Um card é criado, ganho ou perdido.",
          "Um card entra numa etapa.",
          "Um campo é alterado (ou muda para um valor).",
          "Um card fica parado X dias numa etapa.",
          "Chega uma data do card (no dia, X dias antes ou depois). Ex.: 30 dias antes do fim da vigência.",
          "Uma empresa ou pessoa é adicionada."
        ] }
      ] },
      { id: "acoes", title: "Ações disponíveis", blocks: [
        { list: [
          "Enviar mensagem no WhatsApp ou enviar e-mail.",
          "Mover para uma etapa, trocar o responsável, adicionar tag ou preencher um campo.",
          "Agendar atividade ou follow-up.",
          "Criar card em outro funil (ex.: ganhou em Vendas → cria em Pós-venda).",
          "Reagendar ou arquivar o card."
        ] },
        { warn: "Mensagens automáticas saem do WhatsApp da empresa. Use com moderação e com texto personalizado, para proteger o número." }
      ] },
      { id: "cadencia", title: "Modelo de atividades (roteiro por etapa)", blocks: [
        { steps: [
          "No menu ⋯, clique em **Modelo de atividades**.",
          "Para cada etapa, crie as atividades que o vendedor deve fazer (ex.: Abordagem inicial: ligar no dia 1, WhatsApp no dia 2).",
          "Salve. No negócio, o roteiro aparece em **Atividades da etapa**."
        ] }
      ] }
    ],
    related: ["como-criar-e-configurar-um-funil", "como-trabalhar-um-negocio-no-crm"]
  },
  {
    slug: "apolices-e-cobrancas", cat: "pipeline-crm",
    title: "Apólices, renovações e cobranças",
    summary: "Para corretoras: registre apólices, parcelas e renovações dentro do negócio.",
    intro: "Ao ganhar um negócio de seguro, registre a apólice. O Helora acompanha o vencimento das parcelas e agenda a renovação.",
    sections: [
      { id: "registrar", title: "1. Registre a apólice", blocks: [
        { steps: [
          "No negócio, em **Apólices**, clique em **Registrar apólice**.",
          "Preencha **Produto**, **Seguradora**, **Nº da apólice**, **Tipo de vigência** e as datas de **Início** e **Fim da vigência**.",
          "Em **Pagamento**, informe a **Forma**, o **Nº de parcelas**, o **Valor da parcela** e o **Dia do vencimento**.",
          "Em **Renovação**, diga quantos dias antes do vencimento agendar e escolha o **Modelo da mensagem**."
        ] },
        { tip: "Marque **Precisa anexar arquivo na hora de enviar** quando a cobrança leva boleto: o Helora pede o arquivo antes de mandar." }
      ] },
      { id: "cobrar", title: "2. Cobre e acompanhe", blocks: [
        { list: [
          "**Enviar cobrança**: confira a mensagem e clique em **Enviar e marcar paga**.",
          "Em **Relatórios** → **CRM** ficam as apólices **vencendo** e as **parcelas em atraso**, com **Exportar apólices (Excel)**.",
          "**Cancelar apólice** e **Reativar** ficam na própria apólice."
        ] }
      ] }
    ],
    related: ["como-trabalhar-um-negocio-no-crm", "relatorios-e-exportacao-do-crm"]
  },
  {
    slug: "relatorios-e-exportacao-do-crm", cat: "pipeline-crm",
    title: "Relatórios e exportação",
    summary: "Conversão, ticket médio, ciclo de vendas e planilhas do CRM.",
    intro: "Os números do CRM ficam em **Relatórios** → **CRM**, e qualquer funil vira planilha.",
    sections: [
      { id: "relatorio", title: "Ver os números", blocks: [
        { steps: ["No menu lateral, clique em **Relatórios** e abra **CRM**.", "Filtre por **Funil**, **Responsável** e **Situação**."] },
        { list: ["Leads, ganhos, perdidos, em andamento e **Conversão**.", "**Valor ganho**, **Ticket médio** e **Ciclo médio de vendas**.", "**Taxa ganhos x perdidos** e o valor de cada lado."] },
        { p: "Em **Relatórios** → **Carteira**, busque qualquer cliente por CPF, CNPJ, nome ou telefone e veja o próximo vencimento." }
      ] },
      { id: "exportar", title: "Exportar", blocks: [
        { list: [
          "**Relatório em planilha (Excel)** (menu ⋯ do funil): agrupe por mês, seguradora, produto, etapa ou responsável.",
          "**Exportar tabela** e **Exportar todos os leads**, na tela de relatórios.",
          "**Baixar CRM (com anexos)**: um .zip com uma pasta por cliente e uma planilha geral. Escolha o período, se inclui anexos e arquivados, e como organizar as pastas."
        ] }
      ] }
    ],
    related: ["conhecendo-o-crm", "apolices-e-cobrancas"]
  }
];

export const articleBySlug = (slug) => HELP_ARTICLES.find((a) => a.slug === slug) || null;
export const articlesOf = (cat) => HELP_ARTICLES.filter((a) => a.cat === cat);
export const categoryOf = (id) => HELP_CATEGORIES.find((c) => c.id === id) || null;
