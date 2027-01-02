// The private Evolution bridge was retired. Reject even formerly valid tokens.
export async function handleLocalWhatsapp(request: Request) {
  void request;
  return Response.json({ status: "disabled" }, { status: 410 });
}
