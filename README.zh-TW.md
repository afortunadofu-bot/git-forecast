# git-forecast

**合併衝突的氣象預報。** 還沒合併，就先知道哪些分支會撞在一起。

![七條分支的預報](docs/demo.png)

```sh
npx github:afortunadofu-bot/git-forecast
```

用 `npm i -g github:afortunadofu-bot/git-forecast` 裝好之後，就能直接打 `git forecast`。

[English](README.md)

## 為什麼需要

Git 要等你撞上了才告訴你有衝突。以前一次顧一條分支還好，現在五個 AI agent 同時在五個 worktree 改程式，你會想早點知道：誰快撞上誰、撞在哪個檔案、現在哪幾條可以放心合。

它會在暫存目錄裡，把每條分支跟 main、也跟其他每條分支實際合併一次，再告訴你結果。worktree 裡還沒 commit 的修改和新檔案也算在內。

## 怎麼看

| 天氣 | 代表 |
| --- | --- |
| Sunny 晴 | 合得進去，也沒人動到同樣的檔案 |
| Partly cloudy 多雲 | 合得進去，但有別的分支在改同樣的檔案 |
| Rain 雨 | 其中一條先合進去後，另一條就會衝突 |
| Thunderstorm 雷雨 | 現在就跟 main 衝突 |

**STORM CENTRES** 是衝突最集中的檔案。**CLEAR WINDOW** 是可以一起合進去的分支，這組真的逐一合併過，不是用猜的。

## 不會動到你的 repo

不切換分支、不移動 ref、不改 index，過程中產生的物件都放在暫存目錄，結束就刪掉。測試會在執行前後比對 `.git` 裡每個檔案的雜湊值。

需要 git 2.40 以上、Node 20 以上。它不會自動 fetch，想看最新狀況請先跑 `git fetch`。

## 授權

MIT
