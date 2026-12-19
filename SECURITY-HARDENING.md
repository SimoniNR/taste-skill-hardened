# Taste Skill 2.5.1 — versão local endurecida

**Versão:** `2.5.1-hardened.1`. Revisão final em 12/11/2026, Europe/Dublin.
**Base:** [Leonxlnx/taste-skill v2.5.1](https://github.com/Leonxlnx/taste-skill/tree/f6b76575f949707b4e3c37cd86cb44b0b98643e8), commit `f6b76575f949707b4e3c37cd86cb44b0b98643e8`.
Esta é uma derivação local, não uma versão oficial do autor original.

O pacote está pronto para revisão e uso controlado em Claude Code e Codex. Nenhuma instalação global,
registro de marketplace ou alteração em projetos existentes/configurações globais de agentes foi realizada.
Os testes e suas dependências de desenvolvimento ficaram isolados na pasta de trabalho desta conversa.

## Correções

| Risco da auditoria | Correção | Implementação principal |
|---|---|---|
| Leitura de arquivos fora do escopo | Raiz pública fixa; nenhum HTML pode ampliá-la com `../`. Arquivos privados, dotfiles, links/junctions e tipos não públicos são bloqueados. Raiz do disco e diretório pessoal também são recusados. O walker do gate segue a mesma fronteira. | `skills/taste-skill/assets/security/node.mjs:32`; `skills/taste-skill/assets/security/node.mjs:45` |
| Traversal e prefixos de diretórios | Validação de componentes e caminho real, recusando escapes codificados/duplamente codificados, separadores Windows, streams NTFS e mudanças de identidade do arquivo entre checagem e abertura. Todos os nove servidores usam o mesmo handler. | `skills/taste-skill/assets/security/node.mjs:60` |
| Exclusão recursiva perigosa | Cada execução usa um filho temporário exclusivo. A limpeza exige recibo, token e identidade do diretório. Pais e pastas `run-*` existentes não são varridos. Exportar a galeria exige diretório vazio/novo. O instalador não remove recursivamente cópias deixadas por falha de link. | `skills/taste-skill/assets/security/node.mjs:113`; `skills/taste-skill/assets/security/node.mjs:123` |
| Injeção HTML/SVG | Texto do efeito de letras usa nós de texto; HTML dinâmico e SVG inline passam por DOMPurify local. Mantidos gradientes, máscaras, filtros e `use` interno. SVG baixado é validado antes do cache/escrita. Atributos emitidos são escapados e links de créditos aceitam HTTP(S). | `skills/taste-skill/assets/security/markup.js`; `skills/taste-skill/scripts/svg-source.mjs`; `assets/scenes/letter-bar-floods-the-ground/scene.js` |
| Configuração insegura do navegador | Removidos unsafe SwiftShader/WebGPU e bypass do bloqueio de GPU. Sandbox normal e WebGL continuam ativos; depuração fica em loopback/porta efêmera. Encerramento apenas dos processos criados pela ferramenta. | `skills/taste-skill/assets/security/node.mjs:141`; `skills/taste-skill/assets/security/node.mjs:144` |
| Hook ou atualização substituindo o código revisado | Hook do Claude só resolve locais fornecidos pelo host. Sem fallback para scripts de projeto/home. Manifesto Codex aponta à cópia local, não ao `main` upstream. | `skills/taste-skill/SKILL.md`; `.agents/plugins/marketplace.json` |

Também foi fechada uma via adicional de leitura local: metadados de busca de fotos em um projeto
não podem se passar por arquivos da biblioteca nem fornecer URLs arbitrárias; resultados externos
aceitam apenas o esquema esperado de fotografias do Wikimedia Commons.

## Preservação e testes

- **1663 arquivos originais preservados**, sem exclusões. Bibliotecas de referência, paletas,
  tipografia, CSS, SVGs e imagens originais não foram alterados. Todos os módulos de design e checkers permanecem.
- **37 testes de segurança passaram**, cobrindo HTTP real, traversal, arquivos privados, junctions Windows,
  perfis/limpeza, SVG ativo, metadados hostis, créditos, exportação da galeria e hook do Claude em Bash.
- **6 grupos de testes em Chrome passaram:** sete payloads HTML/SVG ficaram inertes;
  a cena de letras preservou conteúdo hostil como texto; 958 SVGs mantiveram geometria e paint servers;
  16 ícones com máscaras/gradientes produziram pixels idênticos; WebGL2 funcionou; os 20 fragmentos de UI carregaram.
- **14 modelos visuais aprovados pela suíte original** em 1440 e 390 px, sem FAIL inesperado ou largura não verificada.
  São 11 heróis, o starter e dois modelos de momentos. A suíte mantém **322 WARN** de design não bloqueantes.
  O starter continua sendo um template: seu checker bruto retorna `1` pelos placeholders previstos;
  a lógica original da suíte os classifica separadamente, sem dispensar falhas de layout. Seus grupos
  previstos são: assets, empty-visual, placeholder, copy-fact, links, lang. Não foi adicionada uma waiver para fazê-lo passar.
  O runner mantém o modo `--quick` do upstream; isso não equivale a testar manualmente cada estado de cada efeito.
- O gate completo **bloqueou corretamente uma página propositalmente incompleta**, com exit code 1 e
  `GATE: FAIL 7 (round 1 of 3)`. Isso é resultado esperado do teste de enforcement, não erro do pacote.
- O checker de performance concluiu **22 verificações**, sem relatório parcial ou FAIL.
- **166 arquivos JS/MJS** passaram por `node --check`; frontmatter/manifestos e codificação UTF-8 também passaram.
- O validador nativo do Claude aceitou o manifesto do plugin, sem erros ou avisos de manifesto.
  Há somente aviso não bloqueante de ícone para publicação em catálogo, fora do escopo deste pacote local.
  O validador genérico de skill-creator não reconhece o campo Claude `hooks`; por isso sua restrição de esquema
  não foi usada para remover uma funcionalidade suportada. O parser do repositório e o teste real do comando do hook passaram.

Evidências resumidas e reproduzíveis estão em [validation](validation/). Ambiente: Windows,
Node 22.23.3 e Chrome/157.0.8103.38. Não houve ativação do skill em uma sessão de modelo Claude/Codex,
nem execução nativa dos testes em Linux/macOS. Os manifestos Codex foram validados estruturalmente;
nenhuma configuração do host foi alterada para simular uma instalação.

## Uso local e mudanças de comportamento

Leia [README.md](README.md) e [references/security.md](skills/taste-skill/references/security.md).
Use uma pasta de projeto descartável. Aponte o agente para o `SKILL.md` desta cópia e para os scripts
por caminhos absolutos. Caso uma instalação por projeto seja desejada, aprove primeiro o projeto escolhido;
copie a pasta completa `skills/taste-skill` para `.claude/skills/design-taste-frontend` ou
`.agents/skills/design-taste-frontend`, conforme o agente. Nada disso foi executado nesta preparação.

`--root` deve ser explícito para demos aninhadas ou assets compartilhados: use a pasta pública do build,
nunca home/raiz do disco. Links para assets devem ser substituídos por cópias. `--profile` agora nomeia
um **pai** em OS temp ou na `.taste-skill` do projeto; a ferramenta cria seu próprio filho e não limpa o pai.
A galeria é exportada em pasta nova/vazia. SVGs com scripts, namespaces ativos, referências externas,
folhas `<style>` arbitrárias ou XML fora do subconjunto passivo são recusados, em vez de aceitos silenciosamente.
Em máquinas sem WebGL seguro, use o fallback existente e relate a limitação; não reative flags inseguras.
Métricas de performance dependem do backend gráfico e devem ser comparadas no mesmo ambiente.

## Riscos restantes

1. **Não é um sandbox de sistema operacional.** Node e hooks têm os direitos do processo que os inicia.
   Para projetos hostis, use isolamento do SO sem segredos ou credenciais de produção.
2. **JavaScript de páginas ainda executa e pode usar a rede.** Não há firewall geral de saída.
   Busca de fotos, ícones, fontes, mapas e formulários configurados continuam sendo funcionalidades intencionais.
   A interceptação do teste de formulário não cobre toda a vida da página.
3. **Prompt injection continua sendo um risco do agente.** As instruções agora explicitam a fronteira de dados,
   mas texto de páginas, clientes e fontes externas não se torna confiável por ser renderizado ou sanitizado.
4. **Dependências e recursos do ambiente importam.** Mantenha Node, Chromium e ffmpeg atualizados;
   falhas de navegador/codec, esgotamento de recursos e um atacante com o mesmo usuário do SO não são eliminados.
5. **Raiz pública significa conteúdo público.** Um segredo salvo deliberadamente sob um nome comum permitido
   dentro dessa raiz pode ser servido. A validação de nomes não classifica o conteúdo de qualquer arquivo.

DOMPurify 3.4.17 foi vendorizado do commit
`a77a3e78b59f72fa4d1c83f22e121ad9cc7d3575`, com licença e hashes em [PROVENANCE.json](PROVENANCE.json).
Não há instalação npm em runtime nem carregamento do sanitizador por CDN.
Não atualize esta cópia com `git pull` ou o instalador upstream sem reaplicar e testar as correções.
O pacote é razoável para trabalho confiável e controlado; não deve ser tratado como autorização para
executar projetos arbitrários com acesso irrestrito a segredos.
