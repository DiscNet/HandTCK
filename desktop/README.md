# HandTCK para Windows

A edição desktop empacota a versão existente do Motion Lab; não redireciona para o site hospedado. Usa Electron/Chromium, servidor HTTP exclusivo de loopback, o mesmo MediaPipe, Three.js, física e visualizações do repositório. Câmera/microfone exigem autorização de sessão. Nenhuma imagem é transmitida pelo servidor local.

## Baixar
Abra [Actions](https://github.com/DiscNet/HandTCK/actions/workflows/windows.yml), selecione a execução Windows concluída com sucesso e baixe o artefato HandTCK-Windows-x64. Extraia o ZIP e execute HandTCK-Windows-x64.exe. É portátil (Windows x64), sem instalação de Node ou Python.

## Desenvolver
Na raiz, com Node 24 e Windows:
```powershell
cd desktop
npm install
npm test
npm start
npm run dist:win
```
O executável será criado em desktop/dist. O script de staging copia os módulos web originais em cada build. Não edite desktop/web (gerado automaticamente).

## Limitações
- As dependências Three.js, Cannon e MediaPipe e os modelos continuam sendo carregados dos CDNs originais; é necessário acesso à internet.
- A edição utiliza GPU quando possível, com fallback CPU do motor original. As permissões de câmera e microfone também dependem das configurações do Windows.
- A API de reconhecimento de voz do Chromium pode não ter o serviço de transcrição disponível no Electron; a legenda não é garantida.
- O executável não está assinado digitalmente. A integração SteamVR/OpenXR ainda não está presente; esta edição é o estúdio de rastreamento, não um driver VR.
- A porta local 49382 é reservada enquanto o aplicativo estiver aberto. O app não abre uma segunda instância.
