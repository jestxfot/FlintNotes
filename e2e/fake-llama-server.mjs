// A stand-in for llama.cpp's server in the tests: the same /health and streamed /v1/chat/completions, fixed answers.
// A JSON request (the markup) gets labels for every numbered line, some of them wrong on purpose; any other gets a paragraph.
import http from 'node:http'

const port = Number(process.argv[process.argv.indexOf('--port') + 1])
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

http.createServer(async (req, res) => {
  if (req.url === '/health') return res.end('{"status":"ok"}')
  let body = ''
  for await (const chunk of req) body += chunk
  const request = JSON.parse(body)
  const user = request.messages.at(-1).content
  let answer
  if (request.response_format) {
    const lines = user.split('\n').filter(l => /^\d+\. /.test(l))
    answer = JSON.stringify({ items: [
      ...lines.map((line, i) => ({ n: i + 1, class: /игр/.test(line) ? 'к' : 'Т', id: i === 1 ? 'Кириллица нельзя' : 'claim-' + (i + 1), old: true })),
      { n: 99, class: 'Т', id: 'nowhere', old: false },
    ] })
  } else {
    answer = 'Если так, то Эндрю погиб ещё до Укуса [1]. А в 1979 году Фредди уже ждал его у дверей. Подумайте об этом [2].'
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const piece of answer.match(/.{1,12}/gs)) {
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: piece } }] }) + '\n\n')
    await sleep(request.response_format ? 0 : 60)
  }
  res.end('data: [DONE]\n\n')
}).listen(port, '127.0.0.1')
