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

It works for people (a Jira space page and a work item panel), for Rovo (the Faultline Broker agent),
and for coding agents (MCP tools for Claude Code and other clients). Everything is computed as the
person asking, so it only uses what they can already see. It never ranks people.

0:00 Two owners who have never talked
0:15 Two maps: who needs to talk, who does
0:35 Why this dependency is risk 93
1:05 Open a bridge
1:25 The loop closes: congruence 58% → 74%
1:50 The Rovo agent on a live sprint
2:20 Claude Code asks who to talk to first (MCP)
2:45 Socio-technical congruence, inside Jira
3:00 Rovo agent: it acts with consent, then checks back
3:40 MCP: is the backlog ready for the next sprint?
4:15 Teamwork Graph: team structure, read as you

The first 1:50 runs on the Sample org, a fictional company that ships with Faultline and is labelled
on screen. From 1:50, everything is live on our demo Jira site.

Research: Cataldo, Wagstrom, Herbsleb & Carley, "Identification of coordination requirements" (CSCW
2006); Cataldo, Herbsleb & Carley, "Socio-technical congruence" (ESEM 2008).

Try it without installing: https://faultline-demo-gamma.vercel.app

Built with Atlassian Forge (Runs on Atlassian), Jira, Rovo, the Atlassian MCP server and the Teamwork
Graph, for Codegeist 2026.
