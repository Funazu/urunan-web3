/// ABI minimal untuk indexer Urunan: event yang dibaca + getCampaign.
export const URUNAN_ABI = [
  {
    type: "event",
    name: "CampaignCreated",
    inputs: [
      { indexed: true, name: "id", type: "uint256" },
      { indexed: true, name: "creator", type: "address" },
      { name: "title", type: "string" },
      { name: "goal", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  },
  {
    type: "event",
    name: "Donated",
    inputs: [
      { indexed: true, name: "id", type: "uint256" },
      { indexed: true, name: "donor", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "raised", type: "uint256" },
      { name: "note", type: "string" },
    ],
  },
  {
    type: "event",
    name: "Withdrawn",
    inputs: [
      { indexed: true, name: "id", type: "uint256" },
      { indexed: true, name: "creator", type: "address" },
      { name: "amount", type: "uint256" },
    ],
  },
  {
    type: "event",
    name: "ProceedsClaimed",
    inputs: [
      { indexed: true, name: "id", type: "uint256" },
      { name: "amount", type: "uint256" },
    ],
  },
  {
    type: "event",
    name: "Refunded",
    inputs: [
      { indexed: true, name: "id", type: "uint256" },
      { indexed: true, name: "donor", type: "address" },
      { name: "amount", type: "uint256" },
    ],
  },
  {
    type: "function",
    name: "getCampaign",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "creator", type: "address" },
          { name: "title", type: "string" },
          { name: "description", type: "string" },
          { name: "imageUrl", type: "string" },
          { name: "goal", type: "uint256" },
          { name: "deadline", type: "uint256" },
          { name: "raised", type: "uint256" },
          { name: "withdrawn", type: "bool" },
        ],
      },
    ],
  },
] as const;
