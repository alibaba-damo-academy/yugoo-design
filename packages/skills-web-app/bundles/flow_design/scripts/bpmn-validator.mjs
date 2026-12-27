import { readFileSync } from "node:fs";
import BpmnModdle from "bpmn-moddle";

const XML_FENCE_RE = /```(?:xml)?\s*([\s\S]*?)```/g;
/** Extract the BPMN XML document from model output (fence-aware). */
function extractXml(text) {
	const candidates = [...text.matchAll(XML_FENCE_RE)].map((match) => match[1] ?? "");
	const candidate = (candidates.find((candidate) => /<(?:[\w.-]+:)?definitions\b/u.test(candidate)) ?? candidates[0] ?? text).trim();
	const start = candidate.indexOf("<");
	return start > 0 ? candidate.slice(start) : candidate;
}
const BPMN_ACTIVITY_TAGS = /* @__PURE__ */ new Set([
	"bpmn:Task",
	"bpmn:UserTask",
	"bpmn:ServiceTask",
	"bpmn:BusinessRuleTask",
	"bpmn:ScriptTask",
	"bpmn:ManualTask",
	"bpmn:SendTask",
	"bpmn:ReceiveTask",
	"bpmn:CallActivity",
	"bpmn:SubProcess"
]);
const BPMN_SYSTEM_ACTIVITY_TAGS = /* @__PURE__ */ new Set([
	"bpmn:ServiceTask",
	"bpmn:BusinessRuleTask",
	"bpmn:ScriptTask",
	"bpmn:SendTask",
	"bpmn:ReceiveTask"
]);
const BPMN_TRIGGER_DEFINITIONS = Object.freeze({
	timer: "bpmn:TimerEventDefinition",
	message: "bpmn:MessageEventDefinition",
	error: "bpmn:ErrorEventDefinition",
	conditional: "bpmn:ConditionalEventDefinition",
	signal: "bpmn:SignalEventDefinition"
});
function asRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}
function stringList(value) {
	return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim() !== "").map((item) => item.trim()) : [];
}
// Use the same typed BPMN import as layout. Prefixes are document-local,
// and annotations, extension data and comments are not control flow.
function processModel({ rootElement: definitions, warnings }) {
	const processes = (definitions.rootElements ?? []).filter(element => element.$type === "bpmn:Process");
	const nodes = new Map(), flows = [], lanes = [], triggers = new Set();
	const diagnostics = [];
	const unresolved = new Map();
	for (const warning of warnings) {
		// Moddle drops unresolved targets from the object. Keep the original
		// endpoint id for the same repair diagnostic as a non-node reference.
		if (warning.element?.$type === "bpmn:SequenceFlow" &&
			(warning.property === "bpmn:sourceRef" || warning.property === "bpmn:targetRef") && warning.value) {
			const refs = unresolved.get(warning.element) ?? {};
			refs[warning.property] = warning.value;
			unresolved.set(warning.element, refs);
		} else diagnostics.push(warning.message);
	}
	function readLanes(laneSet) {
		for (const lane of laneSet.lanes ?? []) {
			lanes.push({ name: lane.name?.trim() ?? "", refs: (lane.flowNodeRef ?? []).map(node => node.id) });
			if (lane.childLaneSet) readLanes(lane.childLaneSet);
		}
	}
	function readScope(scope) {
		for (const laneSet of scope.laneSets ?? []) readLanes(laneSet);
		for (const element of scope.flowElements ?? []) {
			if (element.$type === "bpmn:SequenceFlow") {
				const missing = unresolved.get(element);
				flows.push({
					id: element.id ?? "", name: element.name ?? "",
					source: element.sourceRef?.id ?? missing?.["bpmn:sourceRef"],
					target: element.targetRef?.id ?? missing?.["bpmn:targetRef"]
				});
			} else if (element.$instanceOf("bpmn:FlowNode")) {
				if (element.id) nodes.set(element.id, element);
				else diagnostics.push(element.$type + " requires an id for flow references");
				for (const event of [...element.eventDefinitions ?? [], ...element.eventDefinitionRef ?? []]) triggers.add(event.$type);
				if (element.$instanceOf("bpmn:SubProcess")) readScope(element);
			}
		}
	}
	for (const process of processes) readScope(process);
	return { definitions, processes, nodes, flows, lanes, triggers, diagnostics };
}
function reachableFrom(seeds, graph) {
	const reached = new Set(seeds);
	const pending = [...seeds].sort();
	while (pending.length > 0) {
		const current = pending.pop();
		if (current === void 0) break;
		for (const neighbour of [...graph.get(current) ?? []].sort()) {
			if (reached.has(neighbour)) continue;
			reached.add(neighbour);
			pending.push(neighbour);
		}
	}
	return reached;
}
function addGraphEdge(graph, source, target) {
	const targets = graph.get(source) ?? /* @__PURE__ */ new Set();
	targets.add(target);
	graph.set(source, targets);
}
function semanticDiagnostic(code, message, repair) {
	return `${code}: ${message} Repair: ${repair}`;
}
/**
* Resolve product identity from the canonical role cast, independently of its language.
* @param rawRoles - the existing roles array from flow_design.json.
*/
function flowRoleContext(rawRoles) {
	const diagnostics = [];
	const roles = Array.isArray(rawRoles) ? rawRoles.map(asRecord) : [];
	const roleIds = roles.map((role) => typeof role.id === "string" ? role.id.trim() : "");
	const roleNames = roles.map((role) => typeof role.name === "string" ? role.name.trim() : "");
	const normalizedRoleNames = roleNames.map((name) => name.normalize("NFKC").toLowerCase());
	if (roleIds.some((id) => id === "") || roleNames.some((name) => name === "")) diagnostics.push(semanticDiagnostic("flow_design.invalid_role", "every role requires a non-empty id and display name.", "Complete or remove malformed role records before publishing the process plan."));
	const duplicateRoleIds = [...new Set(roleIds.filter((id, index) => id !== "" && roleIds.indexOf(id) !== index))].sort();
	const duplicateRoleNames = [...new Set(roleNames.filter((name, index) => name !== "" && normalizedRoleNames.indexOf(name.normalize("NFKC").toLowerCase()) !== index))].sort();
	if (duplicateRoleIds.length > 0) diagnostics.push(semanticDiagnostic("flow_design.duplicate_role_id", `role ids are duplicated: ${duplicateRoleIds.join(", ")}.`, "Keep one stable id for each product-wide role."));
	if (duplicateRoleNames.length > 0) diagnostics.push(semanticDiagnostic("flow_design.duplicate_role_name", `role names are duplicated: ${duplicateRoleNames.join(", ")}.`, "Keep one canonical display name for each product-wide role and reuse it in every process."));
	const systemRoles = roles.filter((role) => role.id === "System");
	if (systemRoles.length !== 1) diagnostics.push(semanticDiagnostic("flow_design.missing_system_role", "the product-wide role cast must contain exactly one role with stable id \"System\".", "Keep the built-in System identity and give it one non-empty canonical display name in the authored language."));
	const roleNameSet = new Set(roleNames);
	const systemName = systemRoles.length === 1 && typeof systemRoles[0]?.name === "string" ? systemRoles[0].name.trim() : "";
	return { diagnostics, roleNameSet, systemName };
}
function processRoleErrors(process, processId, { roleNameSet, systemName }) {
	const diagnostics = [];
	const stakeholders = stringList(process.stakeholders);
	const unknown = stakeholders.filter((role) => !roleNameSet.has(role));
	if (unknown.length > 0) diagnostics.push(semanticDiagnostic("flow_design.unknown_stakeholder", `process ${processId} uses stakeholders outside the product-wide role cast: ${[...new Set(unknown)].sort().join(", ")}.`, "Reuse exact role names from roles, or establish the missing evidenced role in the shared cast first."));
	if (systemName !== "" && !stakeholders.includes(systemName)) diagnostics.push(semanticDiagnostic("flow_design.system_not_participating", `process ${processId} does not include the System role ${JSON.stringify(systemName)} as a stakeholder.`, "Include its canonical display name and established product responsibility, or omit a procedure in which the product has no responsibility."));
	if (stringList(process.system_responsibilities).length === 0) diagnostics.push(semanticDiagnostic("flow_design.missing_system_responsibility", `process ${processId} does not state any product/system responsibility.`, "Describe what the product validates, stores, decides, sends, or waits for before BPMN authoring."));
	return diagnostics;
}
function semanticErrors({ nodes, flows, lanes, triggers }, processId, process, roles) {
	// Old file callers have no cast and retain the original Chinese lane semantics.
	// New callers supply the existing canonical cast; identity never comes from a label.
	const roleContext = roles === void 0 ? void 0 : flowRoleContext(roles);
	const systemName = roleContext?.systemName ?? "系统";
	const diagnostics = roleContext === void 0 ? [] : [...roleContext.diagnostics, ...processRoleErrors(process, processId, roleContext)];
	const expectedRoles = stringList(process.stakeholders);
	const systemResponsibilities = stringList(process.system_responsibilities);
	const triggerHints = Array.isArray(process.trigger_hints) ? process.trigger_hints.map(asRecord).filter((hint) => Object.keys(hint).length > 0) : [];
	const processType = typeof process.process_type === "string" ? process.process_type : "linear";
	const laneNames = [];
	const laneNodes = /* @__PURE__ */ new Map();
	const nodeLanes = /* @__PURE__ */ new Map();
	for (const { name, refs } of lanes) {
		laneNames.push(name);
		laneNodes.set(name, [...laneNodes.get(name) ?? [], ...refs]);
		for (const ref of refs) nodeLanes.set(ref, [...nodeLanes.get(ref) ?? [], name]);
	}
	if (expectedRoles.length >= 2) {
		const missing = expectedRoles.filter((role) => !laneNames.includes(role));
		const unexpected = laneNames.filter((role) => !expectedRoles.includes(role));
		if (missing.length > 0 || unexpected.length > 0) diagnostics.push(semanticDiagnostic("flow_design.lane_role_mismatch", `process ${processId}: lane names do not match participating roles; missing=${missing.join(", ") || "none"}, unexpected=${unexpected.join(", ") || "none"}.`, "Use exactly one lane for each supplied stakeholder and do not invent role names."));
		const duplicated = [...nodeLanes].filter(([, owners]) => owners.length !== 1).map(([nodeId]) => nodeId).sort();
		if (duplicated.length > 0) diagnostics.push(semanticDiagnostic("flow_design.ambiguous_lane_assignment", `process ${processId}: flow nodes belong to more than one lane: ${duplicated.slice(0, 8).join(", ")}.`, "Keep exactly one flowNodeRef for each flow node in exactly one responsible lane."));
	}
	if (expectedRoles.includes(systemName)) {
		const systemActivities = [...expectedRoles.length === 1 && laneNames.length === 0 ? new Set(nodes.keys()) : new Set(laneNodes.get(systemName) ?? [])].map((nodeId) => [nodeId, nodes.get(nodeId)?.$type]).filter((entry) => entry[1] !== void 0 && BPMN_ACTIVITY_TAGS.has(entry[1]));
		const humanTasks = systemActivities.filter(([, tag]) => tag === "bpmn:UserTask" || tag === "bpmn:ManualTask").map(([nodeId]) => nodeId).sort();
		if (humanTasks.length > 0) diagnostics.push(semanticDiagnostic("flow_design.human_task_in_system_lane", `process ${processId}: system lane contains human-owned tasks: ${humanTasks.slice(0, 8).join(", ")}.`, "Move human/manual actions to a human lane or use an evidenced automated activity type."));
		const genericTasks = systemActivities.filter(([, tag]) => tag === "bpmn:Task").map(([nodeId]) => nodeId).sort();
		if (genericTasks.length > 0) diagnostics.push(semanticDiagnostic("flow_design.untyped_system_task", `process ${processId}: system responsibilities use generic task nodes: ${genericTasks.slice(0, 8).join(", ")}.`, "Use serviceTask, businessRuleTask, sendTask, receiveTask, or scriptTask according to the established responsibility."));
		if (systemResponsibilities.length > 0 && !systemActivities.some(([, tag]) => BPMN_SYSTEM_ACTIVITY_TAGS.has(tag))) diagnostics.push(semanticDiagnostic("flow_design.system_responsibility_unrealized", `process ${processId}: no typed automated activity realizes the supplied system responsibilities.`, "Add system-lane semantic activities for established responsibilities without inventing new ones."));
	}
	for (const [role, refs] of laneNodes) {
		if (role === systemName) continue;
		const automated = refs.filter((ref) => {
			const tag = nodes.get(ref)?.$type;
			return tag !== void 0 && BPMN_SYSTEM_ACTIVITY_TAGS.has(tag);
		}).sort();
		if (automated.length > 0) diagnostics.push(semanticDiagnostic("flow_design.automation_in_human_lane", `process ${processId}: human lane ${JSON.stringify(role)} owns automated activities: ${automated.slice(0, 8).join(", ")}.`, "Move automated work to the canonical System role's lane and keep human work as userTask or manualTask."));
	}
	const hintedKinds = new Set(triggerHints.map((hint) => typeof hint.kind === "string" ? hint.kind : ""));
	const presentKinds = new Set(Object.entries(BPMN_TRIGGER_DEFINITIONS).filter(([, definition]) => triggers.has(definition)).map(([kind]) => kind));
	triggerHints.forEach((hint, index) => {
		const kind = typeof hint.kind === "string" ? hint.kind : "";
		if (!(kind in BPMN_TRIGGER_DEFINITIONS) || presentKinds.has(kind)) return;
		diagnostics.push(semanticDiagnostic("flow_design.trigger_unrealized", `process ${processId}: declared ${kind} trigger is missing at trigger_hints[${index}]: ${String(hint.trigger ?? "")} -> ${String(hint.expected_outcome ?? "")}.`, `Represent it with ${BPMN_TRIGGER_DEFINITIONS[kind]} and connect its expected outcome.`));
	});
	const inventedKinds = [...presentKinds].filter((kind) => !hintedKinds.has(kind)).sort();
	if (inventedKinds.length > 0) diagnostics.push(semanticDiagnostic("flow_design.ungrounded_trigger", `process ${processId}: BPMN introduces trigger types absent from trigger_hints: ${inventedKinds.join(", ")}.`, "Remove decorative trigger events or first establish the required trigger in the canonical process plan."));
	const outgoing = /* @__PURE__ */ new Map();
	const adjacency = /* @__PURE__ */ new Map();
	const reverseAdjacency = /* @__PURE__ */ new Map();
	for (const flow of flows) {
		outgoing.set(flow.source, [...outgoing.get(flow.source) ?? [], flow]);
		if (!nodes.has(flow.source) || !nodes.has(flow.target)) continue;
		addGraphEdge(adjacency, flow.source, flow.target);
		addGraphEdge(reverseAdjacency, flow.target, flow.source);
	}
	for (const [nodeId, node] of nodes) {
		if (node.$type !== "bpmn:BoundaryEvent") continue;
		const host = node.attachedToRef?.id;
		if (host === void 0 || !nodes.has(host)) continue;
		addGraphEdge(adjacency, host, nodeId);
		addGraphEdge(reverseAdjacency, nodeId, host);
	}
	const starts = new Set([...nodes].filter(([, node]) => node.$type === "bpmn:StartEvent").map(([nodeId]) => nodeId));
	const ends = new Set([...nodes].filter(([, node]) => node.$type === "bpmn:EndEvent").map(([nodeId]) => nodeId));
	const reachable = reachableFrom(starts, adjacency);
	const reachesEnd = reachableFrom(ends, reverseAdjacency);
	const unreachable = [...nodes.keys()].filter((nodeId) => !reachable.has(nodeId)).sort();
	const deadEnds = [...nodes.keys()].filter((nodeId) => !reachesEnd.has(nodeId)).sort();
	if (unreachable.length > 0) diagnostics.push(semanticDiagnostic("flow_design.unreachable_nodes", `process ${processId}: nodes are not reachable from the process start: ${unreachable.slice(0, 8).join(", ")}.`, "Connect them to the same start-to-end narrative or remove unrelated nodes."));
	if (deadEnds.length > 0) diagnostics.push(semanticDiagnostic("flow_design.nodes_without_outcome", `process ${processId}: nodes cannot reach any process end: ${deadEnds.slice(0, 8).join(", ")}.`, "Connect each active path to an explicit named end outcome."));
	const gateways = [...nodes].filter(([, node]) => node.$type.endsWith("Gateway"));
	for (const [nodeId, node] of gateways) {
		const branches = outgoing.get(nodeId) ?? [];
		if (node.$type === "bpmn:ExclusiveGateway" && branches.length >= 2) {
			const unnamed = branches.filter((flow) => flow.name.trim() === "").map((flow) => flow.id || `${flow.source}->${flow.target}`);
			if (unnamed.length > 0) diagnostics.push(semanticDiagnostic("flow_design.unnamed_decision_outcome", `process ${processId}: exclusive decision ${nodeId} has unnamed outcomes: ${unnamed.join(", ")}.`, "Name every outgoing outcome with a concrete answer such as 通过/驳回 or 是/否."));
		}
		if (node.$type === "bpmn:EventBasedGateway") {
			const invalidTargets = branches.map((flow) => flow.target).filter((target) => {
				const tag = nodes.get(target)?.$type;
				return tag !== "bpmn:IntermediateCatchEvent" && tag !== "bpmn:ReceiveTask";
			});
			if (branches.length < 2 || invalidTargets.length > 0) diagnostics.push(semanticDiagnostic("flow_design.invalid_event_race", `process ${processId}: event-based gateway ${nodeId} needs at least two catch-event/receive-task branches; invalid targets=${invalidTargets.join(", ") || "none"}.`, "Connect each branch directly to an evidenced intermediateCatchEvent or receiveTask."));
		}
	}
	if (processType === "parallel" && !gateways.some(([nodeId, node]) => node.$type === "bpmn:ParallelGateway" && (outgoing.get(nodeId)?.length ?? 0) >= 2)) diagnostics.push(semanticDiagnostic("flow_design.parallel_shape_unrealized", `process ${processId}: process_type=parallel has no explicit parallel split gateway.`, "Use a parallelGateway for the evidenced concurrent branches and a join where they synchronize."));
	if (processType === "event_driven" && !gateways.some(([, node]) => node.$type === "bpmn:EventBasedGateway")) diagnostics.push(semanticDiagnostic("flow_design.event_driven_shape_unrealized", `process ${processId}: process_type=event_driven has no eventBasedGateway.`, "Model the evidenced event race with an eventBasedGateway and catching events or receive tasks."));
	return Object.freeze(diagnostics);
}
function structuralErrors({ definitions, processes, nodes, flows, lanes }, processId, roleCount, final) {
	const errors = [];
	if (processes.length !== 1) errors.push("must contain exactly one <bpmn:process>");
	const elements = [...nodes.values()];
	if (elements.filter(node => node.$type === "bpmn:StartEvent").length !== 1) errors.push("must contain exactly one <bpmn:startEvent>");
	if (!elements.some(node => node.$type === "bpmn:EndEvent")) errors.push("must contain at least one <bpmn:endEvent>");
	if (!final && definitions.diagrams?.length) errors.push("must not contain bpmndi/dc/di elements");
	const ids = [...nodes.keys()];
	if (!ids.some(id => id.includes(`_${processId}_`))) errors.push(`element ids must be prefixed with the process id (${processId})`);
	const dangling = [...new Set(flows.flatMap(flow => [flow.source, flow.target]))].filter(endpoint => !nodes.has(endpoint)).map(id => id || "(missing endpoint)").sort();
	if (dangling.length > 0) errors.push(`every sequenceFlow sourceRef/targetRef must reference a declared flow node (task/gateway/event) that is defined with a matching id — declare the missing node(s) or fix the flow. Undeclared ids referenced by flows: ${dangling.slice(0, 8).join(", ")}`);
	if (roleCount >= 2) {
		const laneCount = lanes.length;
		if (!processes.some(process => process.laneSets?.length)) errors.push(`process has ${roleCount} roles — must contain a <bpmn:laneSet> with one <bpmn:lane> per role (see swimlane rule in the brief)`);
		else if (laneCount < 2) errors.push(`process has ${roleCount} roles but only ${laneCount} <bpmn:lane> — one lane per role`);
		else {
			const referenced = new Set(lanes.flatMap(lane => lane.refs));
			const orphans = ids.filter((id) => !referenced.has(id)).sort();
			if (orphans.length > 0) errors.push(`every flow node must be referenced by exactly one lane via <bpmn:flowNodeRef>; missing: ${orphans.slice(0, 6).join(", ")}`);
		}
	}
	return errors;
}
function layoutErrors({ definitions, nodes, flows }) {
	const diagnostics = [];
	const planes = (definitions.diagrams ?? []).map(diagram => diagram.plane).filter(Boolean);
	if (!planes.length) diagnostics.push("must contain a BPMNDiagram and BPMNPlane produced by the Bundle layout script");
	// The layout script stamps the definitions. Preserve saved revisions without relayout.
	const attrs = definitions.$attrs;
	const revision = Object.entries(attrs).find(([key]) => key.endsWith(":layoutRevision") &&
		attrs["xmlns:" + key.split(":")[0]] === "https://autoagent.ai/bpmn/layout")?.[1];
	if (!["9", "10", "11", "12", "13", "14"].includes(revision)) diagnostics.push("must carry supported autoagent:layoutRevision=9, 10, 11, 12, 13 or 14 from the Bundle layout script");
	const elements = planes.flatMap(plane => plane.planeElement ?? []);
	const shapes = elements.filter(element => element.$type === "bpmndi:BPMNShape");
	const edges = elements.filter(element => element.$type === "bpmndi:BPMNEdge");
	const shapeRefs = new Set(shapes.map(shape => shape.bpmnElement?.id));
	const edgeRefs = new Set(edges.map(edge => edge.bpmnElement?.id));
	const missingShapes = [...nodes.keys()].filter(id => !shapeRefs.has(id));
	if (missingShapes.length > 0) diagnostics.push(`layout is missing BPMNShape entries for: ${missingShapes.slice(0, 8).join(", ")}`);
	const messages = (definitions.rootElements ?? []).flatMap(root => root.messageFlows ?? []);
	const flowIds = new Set([...flows, ...messages].map(flow => flow.id).filter(Boolean));
	const missingEdges = [...flowIds].filter(id => !edgeRefs.has(id));
	if (missingEdges.length > 0) diagnostics.push(`layout is missing BPMNEdge entries for: ${missingEdges.slice(0, 8).join(", ")}`);
	if (shapes.some(shape => !shape.bounds)) diagnostics.push("every BPMNShape must contain dc:Bounds");
	if (edges.some(edge => !(edge.waypoint?.length >= 2))) diagnostics.push("every BPMNEdge must contain at least two di:waypoint entries");
	for (const edge of edges) {
		const elementId = edge.bpmnElement?.id;
		if (!flowIds.has(elementId)) continue;
		if (edge.id !== `${elementId}_di`) diagnostics.push(`BPMNEdge ${edge.id || "(missing id)"} must use the layout-script id ${elementId}_di`);
		const waypoints = edge.waypoint ?? [];
		for (let index = 1; index < waypoints.length; index++) {
			const previous = waypoints[index - 1], current = waypoints[index];
			if (Math.abs(previous.x - current.x) > 0.01 && Math.abs(previous.y - current.y) > 0.01) {
				diagnostics.push(`BPMNEdge ${edge.id || elementId} must use orthogonal waypoint segments from the Bundle layout script`);
				break;
			}
		}
	}
	return diagnostics;
}
function record(value, label) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${label} must be a JSON object`);
	return value;
}
function fileInput() {
	const raw = readFileSync(0, "utf8");
	const separator = raw.indexOf("\n");
	if (separator < 0) throw new Error("file input must include structured context");
	return {
		context: record(JSON.parse(raw.slice(0, separator)), "context"),
		xml: raw.slice(separator + 1)
	};
}
function result(diagnostics, extra = {}) {
	process.stdout.write(`${JSON.stringify({
		valid: diagnostics.length === 0,
		diagnostics,
		...extra
	})}\n`);
	if (diagnostics.length > 0) process.exitCode = 1;
}
const operation = process.argv[2];
/** Supplements never become a second BPMN authority. Retain orphan text. */
function validateNodeBindings(elements, processId, value) {
	if (value === void 0) return { diagnostics: [], extra: {} };
	const nodes = record(value, "nodes");
	const bindings = new Map();
	const diagnostics = [], unmapped = [];
	for (const [id, raw] of Object.entries(nodes)) {
		const node = record(raw, `nodes.${id}`);
		if (node.process_ref !== processId) continue;
		const element = node.bpmn_element_ref;
		if (typeof element !== "string" || !elements.has(element)) {
			unmapped.push(id);
			continue;
		}
		const previous = bindings.get(element);
		if (previous !== void 0) diagnostics.push(`flow_design.ambiguous_node_binding: process ${processId}, element ${element} maps to both ${previous} and ${id}; merge their text without loss or repair the exact reference.`);
		else bindings.set(element, id);
	}
	return { diagnostics, extra: { unmapped_nodes: unmapped } };
}
try {
	if (operation === "validate-bpmn-file" || operation === "validate-final-bpmn-file") {
		const { context, xml: rawXml } = fileInput();
		const processId = typeof context.process_id === "string" ? context.process_id.trim() : "";
		if (processId === "") throw new Error("process_id must be non-empty text");
		const processRecord = record(context.process, "process");
		const xml = extractXml(rawXml);
		const final = operation === "validate-final-bpmn-file";
		const sourceDiagnostics = final && xml !== rawXml.trim()
			? ["BPMN artifact must contain XML only, without a Markdown fence or preamble"]
			: [];
		let parsed;
		try {
			parsed = await new BpmnModdle().fromXML(xml);
		} catch (error) {
			result([...sourceDiagnostics, `BPMN parse failed: ${error.message}`]);
		}
		if (parsed) {
			const model = processModel(parsed);
			const bindings = validateNodeBindings(model.nodes, processId, context.nodes);
			result([
				...sourceDiagnostics,
				...model.diagnostics,
				...(final ? layoutErrors(model) : []),
				...structuralErrors(model, processId, stringList(processRecord.stakeholders).length, final),
				...semanticErrors(model, processId, processRecord, context.roles),
				...bindings.diagnostics
			], bindings.extra);
		}
	} else throw new Error("usage: bpmn-validator.mjs <validate-bpmn-file|validate-final-bpmn-file>");
} catch (error) {
	process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
	process.exitCode = 2;
}
