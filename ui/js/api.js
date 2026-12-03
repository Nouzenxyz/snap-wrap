export async function request(path, body) {
  const options =
    body === undefined
      ? {}
      : {
          method: "POST",
          body: body instanceof Blob ? body : JSON.stringify(body),
        };
  const res = await fetch(path, options);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw Error(err.error || "Local recorder request failed.");
  }
  return res.json();
}
