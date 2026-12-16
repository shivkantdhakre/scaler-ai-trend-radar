# Screenshots Capture Guide

No fabricated screenshots are stored in this repository. Once you configure your live credentials (Gemini API Key, Slack Bot Token + Signing Secret, Google Sheets OAuth2), start Docker Compose, and run a manual execution + Slack approval test, capture and save these four screenshots here:

1. `n8n-daily-workflow.png` — Full canvas of `Scaler AI Trend Radar - Daily Trend Radar` after a completed execution in the n8n editor.
2. `n8n-approval-workflow.png` — Full canvas of `Scaler AI Trend Radar - Slack Approval Handler` showing a processed Approve/Reject webhook execution.
3. `slack-approval-card.png` — Slack channel showing a Block Kit approval card (with Approve/Reject buttons) and an updated `[APPROVED]` / `[REJECTED]` card after clicking.
4. `google-sheets-tabs.png` — The `Scaler_AI_Trend_Radar` Google Sheet showing populated rows across `Stories`, `Approved_Content`, and `Run_Log`.
