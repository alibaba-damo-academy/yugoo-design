# Model access and knowledge design

## Shared model entries and knowledge resources

Read [the constellation guide](canvas-guide.md) for the three-band
projection, single midpoint per direction and product-position presentation.
Use optional stable `model_sources` and `knowledge_resources` only when identities
are established or explicitly proposed in new design. Same names, runtime choices
or prose do not prove sharing. Reconstruction preserves actual shared identity
and reports missing information; revision never invents it to complete the view.

An Agent may select `model_source_ref` and independently describe an optional
`model_selection`. The source's `model_connection`, description and active existing
`integration_ref` own the shared connection intent. The Agent's retained
`model_connection/model_service/integration_ref` are then inactive; clearing
the source reference restores their applicability. Preserve their bytes; do not
auto-migrate or delete them. A stale or whitespace reference is a defect, not a
fallback request. Clearing the selector omits the optional reference.

The same entry can serve different selected models. A selected model is product
intent, not a resolved host model or live configuration. Leave it unknown when
not established. Integration records still own actual connection parameters;
no second credentials/settings client or mandatory integration Bundle is added.

An Agent's `knowledge_resource_refs` select independently identified knowledge
bases or long-term memory, classified by the target's `kind`. Definition sharing
does not share user data or access. For a knowledge base, `description` identifies
the material available for consultation, not a second Agent outcome. Optional
`source_and_maintenance` explains where material comes from, who can add/update/
remove it and what changes its availability. Do not invent automatic search,
refresh or indexing. `access_scope` describes relevant personal/project/team
boundaries, not an access grant. Consult the permitted current material and
retain source locations; missing or inaccessible material is an evidence gap.

For long-term memory, `description` identifies information worth carrying between
conversations, such as explicit preferences or accepted conventions, not an
entire chat transcript. Optional `formation_and_update` explains what creates
or updates memory, who decides and how conflicting/incorrect information is
handled. `user_management` describes viewing, correction and clearing, including
what later interactions do after clearing. Preserve observed behavior in
reconstruction; propose user controls explicitly in new design, not as already
implemented facts. `access_scope` identifies whose memory can be used or shared.
Ask about material uncertainty when it changes the experience; otherwise retain
it as unknown. These are product decisions, not storage/retrieval implementation.

`context` remains the Agent's authorized use/material scope and
`memory_retention` its update/retention/deletion policy. When a shared resource
describes common policy, supplement only actual per-Agent use conditions or
differences; without one, these existing Agent fields remain a valid design.
Neither text is a shared store identity. Conversation history, reference materials
and long-term memory are distinct: a history screen does not prove semantic memory.
Changing `kind` hides inapplicable fields but retains all text; legacy broad
descriptions are not automatically split or treated as confirmed new policy.
Omit mechanisms the job does not need.
New maps and references are optional and add no completeness requirement.

## Design model connection without collecting credentials

When no shared model_source_ref is selected, use optional `model_connection`
for one product decision, without choosing an SDK:
- `runtime`: the product will provide a model API settings entrance; the user
  supplies model settings when using it. No connection parameters are needed here.
- `existing`: describe the intended service/configuration plan in `model_service`,
  or select a real existing `integration_ref`. A selected integration owns its
  connection configuration; do not duplicate it. Local text may explain extra
  product intent, not conflicting parameters. Surface contradictions for review.
- `other`: explain the arrangement freely in `model_service`, for example using
  the intended product user's already-configured local model access.

Leave an unknown choice absent; never infer it from the designer's environment.
The model connection tab records design, not working runtime settings. Optional
plans may include an existing company service, official/third-party/local
preference, required modalities or a material data/access boundary. Keep actual
behavior restrictions with the relevant action/context, and supplementary details
in notes, rather than repeating the same requirement. A template is optional;
there is no mandatory model selector, URL, protocol, key or deployment setup form.
Real keys are supplied when using the product, never in Design Files; use only
placeholders such as `${MODEL_API_KEY}`. Do not copy local credentials or probe a
connection. If no real integration exists, leave its reference unset; do not invent
one or force the user to create it here. Switching choices preserves `model_service`
and `integration_ref`, but hidden values are inactive under the selected approach.
Existing text without a choice remains unchanged until an explicit revision.
A service choice does not establish authorization or a working connection, and
the designer's coding-host login does not establish the product user's access.
