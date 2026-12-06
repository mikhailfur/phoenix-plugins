# Phoenix Plugins

Порты Vencord-плагинов и [MoveAllVoice](https://github.com/mikhailfur/MoveAllVoice) для Discord Phoenix, который работает через [Sunbird](https://github.com/sunbird-tools/sunbird).

Все плагины распространяются как одиночные `.js`-файлы. Sunbird ставит их по HTTPS-ссылке, файлу или через редактирование кода, без пересборки клиента.

## Установка

1. Откройте **Settings → Sunbird**.
2. Нажмите установку плагина по ссылке.
3. Вставьте прямую ссылку на `.js`-файл, например:
   ```
   https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/MessageLogger.js
   ```
4. Включите плагин в списке. Настройки появятся на его странице.

Если raw GitHub отдаёт старую версию из кеша, используйте jsDelivr:

```
https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/MessageLogger.js
```

Каталог с кнопками копирования ссылок: [mikhailfur.github.io/phoenix-plugins](https://mikhailfur.github.io/phoenix-plugins/).

## Плагины

| Плагин | Что делает | Ссылка |
| --- | --- | --- |
| **MoveAllVoice** | ПКМ по голосовому каналу → «Move everyone to…» открывает нативное подменю с другими каналами. Плюс команда `/moveall`; длинные списки открываются прокручиваемой страницей. | [raw](https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/MoveAllVoice.js) · [jsDelivr](https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/MoveAllVoice.js) |
| **USRBG** | Пункт «USRBG banner» в меню пользователя: превью, открытие и копирование ссылки. На мобильном добавляется вкладка профиля. | [raw](https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/USRBG.js) · [jsDelivr](https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/USRBG.js) |
| **FakeDeafen** | Показывает собеседникам, что вы deafen/mute, но вы продолжаете слышать и говорить. Кнопка в шапке чата, кнопка в строке аккаунта и Ctrl+Shift+Q. | [raw](https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/FakeDeafen.js) · [jsDelivr](https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/FakeDeafen.js) |
| **CallTimer** | Таймер звонка в панели над строкой аккаунта. Показывает название канала и умеет формат `1:23:45` или `1h 23m 45s`. | [raw](https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/CallTimer.js) · [jsDelivr](https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/CallTimer.js) |
| **MessageLogger** | Оставляет удалённые сообщения, хранит историю правок и удалённые вложения. История переживает перезапуск по умолчанию. | [raw](https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/MessageLogger.js) · [jsDelivr](https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/MessageLogger.js) |
| **ServerInfo** | Компактная страница сервера: обзор, каналы, роли, эмодзи, стикеры, друзья и заблокированные. Открывается из меню сервера или `/serverinfo`. | [raw](https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/ServerInfo.js) · [jsDelivr](https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/ServerInfo.js) |
| **PermissionsViewer** | Роли, серверные права и overwrite'ы канала. «View Permissions» есть в ПКМ по каналу, сообщению и пользователю. | [raw](https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/PermissionsViewer.js) · [jsDelivr](https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/PermissionsViewer.js) |
| **ShowHiddenThings** | Показывает тайм-ауты участников под сообщениями и строку «Invites paused» в тултипе сервера. | [raw](https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/ShowHiddenThings.js) · [jsDelivr](https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/ShowHiddenThings.js) |
| **ChannelSettings** | Добавляет «Channel settings» в ПКМ по любому каналу, включая голосовые: slowmode, NSFW, битрейт, лимит, качество видео и удаление. Имя и тема меняются командой `/channelsettings`. | [raw](https://raw.githubusercontent.com/mikhailfur/phoenix-plugins/main/dist/ChannelSettings.js) · [jsDelivr](https://cdn.jsdelivr.net/gh/mikhailfur/phoenix-plugins@main/dist/ChannelSettings.js) |

## Что важно знать

**MoveAllVoice** требует право `Move Members` в исходном канале и `Connect` в целевом. Участники читаются через libdiscord-команду `voice_participants`, поэтому в список попадают и те, кто зашёл до загрузки плагина. ПКМ открывает нативное подменю, а не `choose`-диалог: на сервере с десятками голосовых каналов тот не прокручивался. На мобильном пункт меню недоступен, но команда `/moveall` остаётся.

**USRBG** не подменяет нативный баннер профиля: в Phoenix нет публичного хука на URL баннера, а сырые методы view tree на desktop — no-op. Вместо этого плагин даёт подменю «USRBG banner» в меню пользователя с превью через нативное уведомление, открытием картинки и копированием ссылки. На мобильном остаётся вкладка профиля.

**FakeDeafen** работает только на desktop. Он перехватывает исходящий gateway-кадр op 4 и отправляет `self_deaf`/`self_mute`, не трогая локальный audio path. Для немедленного применения используется `set_self_mute_deaf` с временным переключением mute. Если Phoenix изменит эту команду, состояние применится при следующем изменении голосового состояния.

**CallTimer** использует `addUserPanel`, потому что в Phoenix нет меню подключения Vencord. Таймер виден в панели над аккаунтом, на desktop.

**MessageLogger** хранит историю только на этом устройстве. «Keep history across restarts» теперь включено по умолчанию; история пишется в plugin storage при удалении и правке. Если первый delete пришёл до того, как `me()` успел определить аккаунт, плагин повторяет сохранение после привязки аккаунта.

**ServerInfo** и **PermissionsViewer** читают локальный кеш Phoenix. Если участник ещё ни разу не попадал в кеш, откройте список участников или его профиль один раз. PermissionsViewer также учитывает тайм-ауты и overwrite'ы каналов.

**ChannelSettings** не открывает нативное окно настроек Phoenix: публичного API для него нет. Плагин добавляет свою страницу в стиле нативных страниц и команду `/channelsettings`. Свободный текст (имя и тема) меняется командой, потому что `choose` не умеет вводить строки; остальные параметры — кнопками. Нужно право `Manage Channels`.

**ShowHiddenThings** портирует только то, что ещё существует в нативном UI Phoenix: тайм-ауты и приостановленные инвайты. Mod View в Phoenix нет, поэтому соответствующая настройка Vencord не переносилась.

## Права

Плагины запрашивают только нужное:

- `gateway`: события и локальный кеш, нужен почти всем;
- `discord`: запросы к Discord API от вашего аккаунта, нужен MoveAllVoice, MessageLogger и ChannelSettings;
- `discord-read`: чтение профиля, нужно ServerInfo и CallTimer;
- `http`: загрузка баннеров USRBG;
- `hooks`: перехват исходящих gateway-кадров, нужен FakeDeafen.

Sunbird показывает список прав на странице каждого плагина.

## Совместимость

Собрано и проверено на Sunbird `0.7.0` (Phoenix build `356207`), Linux x86-64. Все девять бандлов загружаются без ошибок; команды `/moveall`, `/serverinfo` и `/channelsettings` появляются в списке. Функции, которым нужен активный аккаунт и голосовой канал, стоит проверить на своём клиенте после установки.

## Сборка

```sh
npm install
npm run check
npm run build
npm test
```

`dist/` с готовыми `.js`-файлами лежит в репозитории, потому что клиент ставит плагины прямо по ссылке. После изменений запустите `npm run build`, закоммитьте `dist/` и обновите тег/ссылку.

## Лицензия

GPL-3.0-or-later. Подробности и происхождение кода в [NOTICE](NOTICE).

MIT для этого набора не подходит: Vencord и MoveAllVoice распространяются под GPL-3.0, а порт является производной работой. Перелицензировать такую смесь в MIT нельзя. Если нужен именно MIT, придётся писать все плагины заново, не используя GPL-код и не перенося его структуру.

Проект не связан с Discord, Sunbird или Vencord.
