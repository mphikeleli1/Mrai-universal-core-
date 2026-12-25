export function createChannelPayloadService({ sealer, repository, idGenerator, keyId, clock }) {
  if(!sealer?.seal || !repository?.insert || !idGenerator?.next || !keyId || !clock?.now) throw new TypeError("Protected payload dependencies missing");
  return {
    async prepare({ownerUserId,purpose,value}) {
      const payloadId=idGenerator.next();
      return sealer.seal({ownerUserId,payloadId,purpose,plaintext:JSON.stringify(value),keyId});
    },
    async store({ownerUserId,purpose,value}) {
      const sealed=await this.prepare({ownerUserId,purpose,value});
      await repository.insert(sealed,clock.now());
      return sealed.payloadId;
    }
  };
}
