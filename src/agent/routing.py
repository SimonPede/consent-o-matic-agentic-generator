from typing import Literal
from src.agent.state import AgentState
from langgraph.graph import END

def llm_call_budget(state: AgentState) -> int:
    """Returns the current LLM-call budget.

    Dynamic budgeting: each completed human review increases the allowed LLM-call budget by 5.
    """
    return 20 + (state.get("human_review_count", 0) * 5)

def route_after_llm(state: AgentState) -> Literal["tool_node", "human_review_node", "rule_output_node"]:
    """Routes execution after an LLM step based on tool calls and call budget."""
    last_message = state["messages"][-1]

    tool_calls = getattr(last_message, "tool_calls", None) or []

    #A message without tool calls is a final answer (<rule> or <abort>) and is always parsed first,
    #even if this was the last call within the budget. Before, the budget check came first, so a
    #final answer given exactly on the last budgeted call was never parsed. If the answer contains
    #no valid rule/abort, route_after_rule enforces the budget instead.
    if not tool_calls:
        return "rule_output_node"

    if state.get("llm_calls", 0) >= llm_call_budget(state):
        return "human_review_node"

    for tool_call in tool_calls:
        if tool_call["name"] == "request_human_review":
            return "human_review_node"

    return "tool_node"

def route_after_rule(state: AgentState) -> Literal["llm_node", "human_review_node", "__end__"]:
    """
    Routes to END when a final rule is available or the model aborted intentionally.

    Otherwise, loops back to the LLM node for further refinement, unless the LLM-call budget is
    used up: then the run goes to human review, exactly as route_after_llm does for tool calls.
    """
    if state.get("final_result") or state.get("model_aborted") == True:
        return END

    #Without this check, a model that keeps answering without tool calls and without a valid
    #<rule>/<abort> would loop llm_node --> rule_output_node --> llm_node beyond the budget.
    if state.get("llm_calls", 0) >= llm_call_budget(state):
        return "human_review_node"

    return "llm_node"
