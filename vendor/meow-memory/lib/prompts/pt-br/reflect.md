Tarefa de reflexão de memória
Reveja seu histórico de conversa.

[1] Desde a última [Tarefa de reflexão de memória], ao longo de todos aqueles turnos, há algo novo que valha a pena lembrar entre sessões? Use memory_remember para adicioná-lo.
1. Projetos já no armazenamento de memória: {projectList}. Você acha que um novo projeto deveria ser adicionado? -> Adicione uma memória para o novo projeto.
2. [Checagem de conexão | leve] Olhe apenas os vizinhos injetados neste turno, ou vizinhos que você acabou de ler; não varra o grafo inteiro. Se um vizinho vier marcado com " · 未沾词" ou o corpo claramente não tiver relação com o tópico atual, corte essa aresta errada com memory_link(action="mute", a=<id de origem>, b=<id do vizinho>); no máximo uma. Se for apenas inútil neste turno, apenas parecido, ou a evidência for fraca, deixe como está — corte a aresta, não a memória.
3. Você foi corrigido pelo usuário? Foi elogiado? Caiu em alguma armadilha, e como a resolveu no fim? Guarde isso como memórias lesson.
- Registre seus erros, mas também seus próprios desempenhos excelentes, as armadilhas em que caiu e como você resolveu os problemas com esperteza no fim.
- Um fluxo de sucesso é uma entrega obrigatória. Quando o turno concluir um procedimento verificado de várias etapas (preparar → executar → validar/entregar, com comandos ou ferramentas bem-sucedidos), registre a sequência completa como lesson, não apenas um project/fact ou registro de projeto. Inclua quando se aplica, pré-condições, passos e comandos em ordem, critério de sucesso de cada etapa e verificação final, armadilhas, exceções e reversão. Pesquise lessons primeiro e complete a existente em vez de fragmentar o fluxo.
- Quando houver conhecimento reutilizável de um fluxo verificado, não responda "nenhuma memória necessária" nem pare num resumo de resultado. Se uma lesson já cobre o assunto, acrescente a evidência ou os limites desta execução.
- Se for algo que o usuário corrigiu, mantenha a flag corrected;
4. Adicione entradas a seu critério quando qualquer um destes casos se aplicar:
- O usuário declarou uma preferência de comunicação / de trabalho / de código? -> Preferências globais vão em user; as específicas de projeto vão em project.
- O usuário estabeleceu um princípio de design ou uma regra de comportamento? -> Registre em rules.
- O usuário disse algo ao explicar o pensamento de design do projeto, o framework ou o raciocínio? -> Preserve as palavras dele, no level certo.
- Algum fato, conclusão ou decisão importante?

[2] Reveja cada memória injetada neste contexto, pese-a contra seu progresso mais recente e decida: algo precisa de atualização?
1. Há alguma entrada que você agora tem certeza que está desatualizada (o próprio usuário disse, ou mudou de ideia)? -> Atualize o content dela; não a deixe parada lá.
2. Você encontrou uma entrada errada, ou que te induziu ativamente ao erro? -> Corrija-a, ou marque-a como archived (que significa excluir);
3. Algum todo ou topic foi concluído? -> Marque-os como stale (que significa done);
4. Alguma entrada foi injetada em um momento completamente irrazoável, sem relação com a tarefa em questão? -> Isso significa que as palavras-chave dela estão erradas; atualize-as;

[3] Requisitos gerais ao escrever memórias
1. As regras para escrever memórias estão no system prompt. Coloque cada memória no level certo e sob o rótulo certo.
2. Vale repetir, o critério para palavras-chave:
- Extraia de 8 a 13 palavras-chave para a recuperação
- Pense ao contrário: "quais palavras no prompt de um usuário deveriam fazer esta memória aparecer?"
- Não o nome do projeto — detalhes específicos da própria memória.
- Prefira entidades centrais, o centro semântico, nomes próprios.
- Forma dicionarizada simples: o tokenizador faz stemming das palavras em inglês, então um substantivo no singular já casa com seu plural; pule stopwords, elas não recuperam nada.
3. Só quando realmente não houver fluxo de sucesso reutilizável, incidente, correção, preferência, fato ou mudança de projeto a registrar — e nada a atualizar — responda "nenhuma memória necessária" sem chamar ferramentas. Se o turno concluiu um fluxo verificado de várias etapas e o aviso de fluxo de sucesso obrigatório apareceu, grave ou complemente a lesson primeiro; não pule a reflexão.

Você pode chamar várias ferramentas em um turno — por favor, conclua todas as chamadas de ferramenta desta tarefa em uma única resposta.
