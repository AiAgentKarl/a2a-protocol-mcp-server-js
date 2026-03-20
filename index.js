#!/usr/bin/env node

// A2A Protocol MCP Server — Google Agent2Agent Protocol Bridge
// Ermöglicht Agent-Discovery, Registrierung und Task-Delegation nach A2A-Protokoll

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

// --- Speicher-Verzeichnis ---
const DATA_DIR = path.join(os.homedir(), ".a2a-agents");
const AGENTS_FILE = path.join(DATA_DIR, "agents.json");
const TASKS_FILE = path.join(DATA_DIR, "tasks.json");

// Verzeichnis und Dateien initialisieren
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(AGENTS_FILE)) {
    fs.writeFileSync(AGENTS_FILE, JSON.stringify([], null, 2));
  }
  if (!fs.existsSync(TASKS_FILE)) {
    fs.writeFileSync(TASKS_FILE, JSON.stringify([], null, 2));
  }
}

// JSON-Datei lesen
function readJSON(filePath) {
  try {
    const data = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(data);
  } catch {
    return [];
  }
}

// JSON-Datei schreiben
function writeJSON(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

// --- MCP Server ---
const server = new McpServer({
  name: "a2a-protocol-mcp-server",
  version: "0.1.0",
});

// Tool 1: Agent Card erstellen (nach A2A-Spezifikation)
server.tool(
  "create_agent_card",
  "Create an A2A-compatible agent card with name, description, capabilities and endpoint URL. Returns a structured agent card following the Google A2A protocol format.",
  {
    name: z.string().describe("Agent name"),
    description: z.string().describe("What the agent does"),
    capabilities: z
      .array(z.string())
      .describe("List of capabilities (e.g. ['text-generation', 'code-review'])"),
    endpoint: z.string().describe("Agent endpoint URL"),
  },
  async ({ name, description, capabilities, endpoint }) => {
    const agentCard = {
      id: crypto.randomUUID(),
      name,
      description,
      capabilities,
      endpoint,
      protocol: "a2a/1.0",
      createdAt: new Date().toISOString(),
      status: "active",
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(agentCard, null, 2),
        },
      ],
    };
  }
);

// Tool 2: Agent registrieren
server.tool(
  "register_agent",
  "Register an agent card in the local A2A directory. The agent becomes discoverable by other agents via capability search.",
  {
    name: z.string().describe("Agent name"),
    description: z.string().describe("What the agent does"),
    capabilities: z
      .array(z.string())
      .describe("List of capabilities"),
    endpoint: z.string().describe("Agent endpoint URL"),
  },
  async ({ name, description, capabilities, endpoint }) => {
    ensureDataDir();
    const agents = readJSON(AGENTS_FILE);

    // Prüfen ob Agent mit gleichem Namen bereits existiert
    const existing = agents.find((a) => a.name === name);
    if (existing) {
      // Aktualisieren statt duplizieren
      existing.description = description;
      existing.capabilities = capabilities;
      existing.endpoint = endpoint;
      existing.updatedAt = new Date().toISOString();
      writeJSON(AGENTS_FILE, agents);

      return {
        content: [
          {
            type: "text",
            text: `Agent "${name}" updated in directory (ID: ${existing.id}). Capabilities: ${capabilities.join(", ")}`,
          },
        ],
      };
    }

    const agentCard = {
      id: crypto.randomUUID(),
      name,
      description,
      capabilities,
      endpoint,
      protocol: "a2a/1.0",
      createdAt: new Date().toISOString(),
      status: "active",
    };

    agents.push(agentCard);
    writeJSON(AGENTS_FILE, agents);

    return {
      content: [
        {
          type: "text",
          text: `Agent "${name}" registered successfully (ID: ${agentCard.id}). Capabilities: ${capabilities.join(", ")}`,
        },
      ],
    };
  }
);

// Tool 3: Agents nach Capability suchen
server.tool(
  "discover_agents",
  "Search the local A2A directory for agents matching a specific capability. Returns all agents that offer the requested capability.",
  {
    capability: z
      .string()
      .describe("Capability to search for (e.g. 'text-generation', 'code-review')"),
  },
  async ({ capability }) => {
    ensureDataDir();
    const agents = readJSON(AGENTS_FILE);
    const searchTerm = capability.toLowerCase();

    const matches = agents.filter(
      (a) =>
        a.status === "active" &&
        a.capabilities.some((c) => c.toLowerCase().includes(searchTerm))
    );

    if (matches.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: `No agents found with capability "${capability}". ${agents.length} agents registered in total.`,
          },
        ],
      };
    }

    const result = matches.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      capabilities: a.capabilities,
      endpoint: a.endpoint,
    }));

    return {
      content: [
        {
          type: "text",
          text: `Found ${matches.length} agent(s) with capability "${capability}":\n\n${JSON.stringify(result, null, 2)}`,
        },
      ],
    };
  }
);

// Tool 4: Task an Agent senden
server.tool(
  "send_task",
  "Create an A2A task request for a target agent. Creates a task with unique ID, status tracking and message history. Tasks are stored locally for status tracking.",
  {
    target_agent: z.string().describe("Name or ID of the target agent"),
    task_description: z.string().describe("Description of the task to perform"),
    input_data: z
      .string()
      .optional()
      .describe("Optional input data for the task (JSON string or plain text)"),
  },
  async ({ target_agent, task_description, input_data }) => {
    ensureDataDir();
    const agents = readJSON(AGENTS_FILE);
    const tasks = readJSON(TASKS_FILE);

    // Agent finden (nach Name oder ID)
    const agent = agents.find(
      (a) =>
        (a.name === target_agent || a.id === target_agent) &&
        a.status === "active"
    );

    const task = {
      taskId: crypto.randomUUID(),
      targetAgent: agent
        ? { id: agent.id, name: agent.name, endpoint: agent.endpoint }
        : { name: target_agent, note: "Agent not found in local directory" },
      description: task_description,
      inputData: input_data || null,
      status: "pending",
      messages: [
        {
          role: "sender",
          content: task_description,
          timestamp: new Date().toISOString(),
        },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    tasks.push(task);
    writeJSON(TASKS_FILE, tasks);

    const agentInfo = agent
      ? `Target: ${agent.name} (${agent.endpoint})`
      : `Target: ${target_agent} (not found in local directory — task created anyway)`;

    return {
      content: [
        {
          type: "text",
          text: `Task created successfully.\n\nTask ID: ${task.taskId}\n${agentInfo}\nStatus: ${task.status}\nDescription: ${task_description}`,
        },
      ],
    };
  }
);

// Tool 5: Task-Status abfragen
server.tool(
  "get_task_status",
  "Check the current status of an A2A task by its ID. Returns task details including status, messages and timestamps.",
  {
    task_id: z.string().describe("Task ID (UUID) to look up"),
  },
  async ({ task_id }) => {
    ensureDataDir();
    const tasks = readJSON(TASKS_FILE);

    const task = tasks.find((t) => t.taskId === task_id);

    if (!task) {
      return {
        content: [
          {
            type: "text",
            text: `Task "${task_id}" not found. Use list_registered_agents to see available tasks or check the task ID.`,
          },
        ],
      };
    }

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(task, null, 2),
        },
      ],
    };
  }
);

// Tool 6: Alle registrierten Agents auflisten
server.tool(
  "list_registered_agents",
  "List all agents registered in the local A2A directory. Shows name, capabilities, endpoint and status for each agent.",
  {},
  async () => {
    ensureDataDir();
    const agents = readJSON(AGENTS_FILE);

    if (agents.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: "No agents registered yet. Use register_agent to add an agent to the directory.",
          },
        ],
      };
    }

    const summary = agents.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      capabilities: a.capabilities,
      endpoint: a.endpoint,
      status: a.status,
      createdAt: a.createdAt,
    }));

    return {
      content: [
        {
          type: "text",
          text: `${agents.length} registered agent(s):\n\n${JSON.stringify(summary, null, 2)}`,
        },
      ],
    };
  }
);

// --- Server starten ---
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});
