# Consultas direto no JSON

Referência de [SKILL.md](SKILL.md): consultas que o `cg.mjs` não cobre (atributos, código morto) e equivalentes sem Node. `G` é o caminho do grafo (`.nero-code-graph/graph.json`). Formato dos campos: [schema.md](schema.md).

## jq

```sh
G=.nero-code-graph/graph.json

# Quem chama o método (1 salto)
jq -r --arg id 'method:src/orders/OrderService.cs#PlaceOrder' \
  '.edges[] | select(.to==$id and (.kind=="calls" or .kind=="dispatches"))
   | "\(.from) [\(.provenance)] \(.evidence.file):\(.evidence.line)"' "$G"

# Achar ids por nome
jq -r '.nodes[] | select(.name | test("PlaceOrder"; "i")) | .id' "$G"

# Métodos com um atributo (endpoints, jobs): troque HttpGet por Task, Authorize...
jq -r '.nodes[] | select(.kind=="method" and any(.attributes[]?; .name=="HttpGet"))
   | "\(.id) \(.location.file):\(.location.line)"' "$G"

# Rota de cada action: argumentos do atributo HTTP do método
jq -r '.nodes[] | select(.kind=="method") | . as $n
   | .attributes[]? | select(.name|test("^Http|^Route$"))
   | "\($n.id) [\(.name)] \([.arguments[].value] | join(","))"' "$G"

# Candidatos a código morto (amostra de até 10) e contagens por motivo
jq '.stats.methodsWithoutCalls | map_values(.count)' "$G"
jq -r '.stats.methodsWithoutCalls.unexplained.sampleIds[]' "$G"

# Métodos de produção sem nenhuma chamada de entrada (lista completa)
jq -r '([.edges[] | select(.kind=="calls" or .kind=="dispatches") | .to] | unique) as $called
   | .nodes[] | select(.kind=="method" and (.testCode|not) and (.id as $i | $called | index($i) | not))
   | .id' "$G"

# Quem grava em uma tabela (direto na tabela ou em qualquer coluna dela)
jq -r --arg t 'ORDERS' '.edges[] | select(.kind=="writes"
   and (.to=="table:\($t)" or (.to|startswith("column:\($t)."))))
   | "\(.from) -> \(.to) \(.evidence.file):\(.evidence.line)"' "$G"
```

## PowerShell (sem jq nem Node)

```powershell
$g = Get-Content .nero-code-graph/graph.json -Raw | ConvertFrom-Json

# Quem chama o método
$id = 'method:src/orders/OrderService.cs#PlaceOrder'
$g.edges | Where-Object { $_.to -eq $id -and $_.kind -in 'calls','dispatches' } |
  Select-Object from, provenance, @{n='at'; e={ "$($_.evidence.file):$($_.evidence.line)" }}

# Métodos com um atributo
$g.nodes | Where-Object { $_.kind -eq 'method' -and ($_.attributes.name -contains 'HttpGet') } |
  Select-Object id, @{n='at'; e={ "$($_.location.file):$($_.location.line)" }}
```

Em grafos grandes (dezenas de MB), `ConvertFrom-Json` do Windows PowerShell 5.1 é lento; prefira `pwsh` 7, jq ou o `cg.mjs`.
