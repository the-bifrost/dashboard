# Bifrost Dashboard — Flow Editor

Editor visual de automações da Bifrost, no estilo **Node-RED**. Permite montar fluxos
ligando dispositivos, escolhendo protocolos e definindo para onde os dados são roteados —
tudo gravado no **Flow Engine** do Dispatcher (`automations.json`).

## Como funciona

A dashboard é um front-end estático (Drawflow, sem build) servido por um pequeno backend Flask
que atua como **proxy** para a API do Dispatcher. O editor:

- lê os dispositivos em `GET /devices` (mostra o protocolo de cada um);
- carrega o fluxo atual em `GET /automations`;
- salva o fluxo desenhado em `POST /automations` (aplicado a quente, sem reiniciar a Bifrost);
- acende os nós em tempo real ouvindo o WebSocket `/events` do Dispatcher.

### Tipos de nó (espelham `dispatcher/engine/nodes.py`)

| Nó | Função | Config |
|----|--------|--------|
| **Entrada** | escuta mensagens de um dispositivo | `device_id` |
| **Filtro** | deixa passar por condição | `field`, `op`, `value` |
| **Transformar** | altera o payload | `set: {chave: valor\|$caminho}` |
| **Saída** | envia ao dispositivo (protocolo do device) | `device_id` |
| **Debug** | registra a mensagem no log | — |

O formato salvo é `{ nodes: [{id, type, config, x, y}], wires: [{from, to}] }`; os campos
`x`/`y` guardam o layout e são ignorados pelo engine.

## Rodando

```bash
pip install -r requirements.txt

# Dispatcher precisa estar no ar (padrão http://127.0.0.1:8000)
export DISPATCHER_URL=http://127.0.0.1:8000   # opcional
python app.py
```

Acesse `http://localhost:5000`.

### Variáveis de ambiente
| Var | Padrão | Descrição |
|-----|--------|-----------|
| `DISPATCHER_URL` | `http://127.0.0.1:8000` | API do Dispatcher |
| `HOST` | `0.0.0.0` | bind do servidor |
| `PORT` | `5000` | porta |
| `DEBUG` | `0` | **mantenha `0`** em produção (o modo debug do Werkzeug expõe RCE) |

## Notas
- O editor continua usável mesmo com o Dispatcher offline (modo desenho); apenas a sincronização
  e o salvar ficam indisponíveis até reconectar.
- Versão anterior da dashboard (monitor de tópicos MQTT crus) foi substituída por este editor,
  integrado à API do Dispatcher. O histórico permanece no git.
