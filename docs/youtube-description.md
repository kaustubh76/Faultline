# Faultline: YouTube title and description

For the upload (Public). Before publishing, set each chapter time to the final cut: YouTube needs the
first chapter at 0:00, at least three chapters, and each one at least 10 seconds long.

## Title

Faultline: find the cross-team dependencies where nobody is talking (Codegeist 2026)

## Description

Faultline is a Forge app for Jira. It lays two maps on top of each other: which work depends on which
(who needs to talk) and who actually talks in Jira, in comment threads and @mentions over the last 90
days. A dependency whose owners aren't talking is a fault line, scored 0–100 by deadline, priority and
whether it crosses teams. Faultline explains each one, names a bridge person, opens the conversation
when you ask, and follows up until the owners connect.

It works for people (a Jira space page and a work item panel), for Rovo (Faultline Broker, a Rovo
agent that briefs the conversation, opens it with your consent and follows up until the owners
connect), and for coding agents (MCP tools for Claude Code and other clients). Everything is computed as the
person asking, so it only uses what they can already see. It never ranks people.

0:00 The problem: two owners who never talk
0:12 Live: Atlassian Home, into Jira, the Faultline tab
0:23 Two maps, congruence, and why this one is risk 100
0:57 Faultline Broker in Rovo, on the live sprint
1:29 Jira Automation: the Broker speaks up when work starts
1:55 A bridge drafted by the Broker, confirmed by a person
2:15 Followed up until Connected
2:28 The deployed demo site: the loop closes, congruence 74%
2:44 Faultline

Everything in the video is a live screen recording of our demo Jira site and the deployed demo website, recorded on 22 Dec 2026. The narration is
text-to-speech. A Sample org (a fictional company, labelled on screen) ships with the app so you can try
it without data.

Research: Cataldo, Wagstrom, Herbsleb & Carley, "Identification of coordination requirements" (CSCW
2006); Cataldo, Herbsleb & Carley, "Socio-technical congruence" (ESEM 2008).

Try it without installing: https://faultline-demo-gamma.vercel.app

Built with Atlassian Forge (Runs on Atlassian), Jira, Rovo, the Atlassian MCP server and the Teamwork
Graph, for Codegeist 2026.
