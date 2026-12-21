"""Send a non-streaming chat request to the local Envoy Router."""
import json
import os
import urllib.request

url = "http://127.0.0.1:" + os.getenv("PORT", "8787")
data = {"model": "auto", "messages": [{"role": "user", "content": "Say hello."}]}
request = urllib.request.Request(
    url + "/v1/chat/completions",
    data=json.dumps(data).encode(),
    headers={"Content-Type": "application/json"},
)
if os.getenv("ENVOY_CLIENT_TOKEN"):
    request.add_header("Authorization", "Bearer " + os.environ["ENVOY_CLIENT_TOKEN"])
client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
with client.open(request, timeout=190) as response:
    print(json.load(response)["choices"][0]["message"]["content"])
