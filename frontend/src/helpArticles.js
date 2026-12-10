// Central de ajuda (/ajuda): artigos passo a passo com prints reais das telas.
// Texto: **negrito** para nomes de botões e menus. Blocos de cada seção:
//   { p: "parágrafo" } · { steps: ["passo", …] } · { img: "arquivo", alt: "descrição" }
//   { tip: "dica" } · { warn: "atenção" } · { note: "observação" }
export const HELP_UPDATED = "01/12/2026";
const IMG = (f) => `/ajuda-img/${f}.webp`; // fora de /ajuda para não brigar com a rota da página

export const HELP_CATEGORIES = [
  { id: "primeiros-passos", title: "Primeiros passos", icon: "rocket", desc: "Deixe a sua empresa pronta para atender: WhatsApp, equipe e setores." },
  { id: "conversas", title: "Conversas", icon: "chat", desc: "Atenda, transfira e encerre conversas no dia a dia." }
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
        { p: "A conversa vai para **Fechados**. Se o cliente mandar mensagem de novo, ela reabre como um novo atendimento (e passa pelo robô, se a empresa usar um)." }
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
        { img: IMG("conversa-anexar"), alt: "Menu de anexos aberto com as opções Foto, vídeo ou arquivo, Contato, Localização, Figurinha e Agendar mensagem" }
      ] },
      { id: "audio", title: "Áudio", blocks: [
        { steps: ["Clique no **microfone** à direita do campo de mensagem e fale.", "Para enviar, clique no botão de enviar. Para desistir, clique em **Descartar**."] },
        { note: "O áudio chega para o cliente como áudio de voz do WhatsApp, igual ao gravado no celular." }
      ] },
      { id: "outros", title: "Contato, localização, figurinha e agendamento", blocks: [
        { p: "No mesmo menu do clipe você encontra:" },
        { list: [
          "**Contato**: envia um contato da sua agenda.",
          "**Localização**: cole o link do Google Maps ou as coordenadas.",
          "**Figurinha**: envia uma figurinha.",
          "**Agendar mensagem**: escolhe dia e hora para a mensagem sair sozinha. Pode ser um envio único ou repetir todo mês ou a cada X dias."
        ] }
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
  }
];

export const articleBySlug = (slug) => HELP_ARTICLES.find((a) => a.slug === slug) || null;
export const articlesOf = (cat) => HELP_ARTICLES.filter((a) => a.cat === cat);
export const categoryOf = (id) => HELP_CATEGORIES.find((c) => c.id === id) || null;
