---
name: builtin-live-page
description: Check the appearance or behavior of a workspace HTML preview or a frontend-card iframe in the current chat.
---

# Check the page the user means

## A standalone workspace HTML file

Use the local/ path returned by the file tools. Read with local scope for source, and edit that file for a requested repair. When InspectPage offers screenshot, pass the path to see the rendered preview. To test a control, identify its selector in the source and use RunJavaScriptApi with st.workspacePreview.click(path, selector). With image input enabled, take a fresh image of the same path to see the result.

The preview runs the single file in the workspace. Report what happened there. This workflow needs no character-card writeback or chat-floor rebuild. If the tool offers no screenshot, report source findings separately from anything visually verified.

## An iframe already running on a chat floor

Use InspectPage list to identify the floor and frame. Keep that frame for the inspection: find by visible words, inspect the control and its hit tests, or read dom, styles and errors for that document. For an open panel, a screenshot of that frameId, when available, preserves its current state. A host panel outside the floor iframe is outside this tool's target.

For a repair to saved card behavior, identify the current card and its matching source with CardFiles. Follow [verify-changes](references/verify-changes.md) to save the affected paths, rebuild the intended floor and check the replacement. Report the observed result on that floor.

## Before exercising a control

Exercise local UI actions such as opening a tab or expanding a panel, then check their visible result. Check the handler or startup script first when a click or rebuild could spend money, send a message, grant rewards, delete data or change gameplay state. Exercise those effects only with specific user authorization or in an isolated test that cannot affect the user's data or incur charges.
