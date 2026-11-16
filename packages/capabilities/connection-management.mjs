const schema=properties=>({type:'object',properties,additionalProperties:false});
export const connectionManagementDefinitions=[
 {name:'tormie_connections_catalog',description:'Discover supported service setup entrances. Metadata only; availability is not a connected account or permission.',inputSchema:schema({})},
 {name:'tormie_connections_list',description:'Search this account’s connections and inspect exact tools selected for this Agent, including their input schemas. Page with next_offset; discovery grants no authority.',inputSchema:schema({query:{type:'string',maxLength:200},connection_id:{type:'string',format:'uuid'},offset:{type:'integer',minimum:0,maximum:10000},limit:{type:'integer',minimum:1,maximum:20}})},
 {name:'tormie_connection_propose',description:'Ask the person to connect a service in Tormie. Returns a durable review URL, never credentials or consent. No connection or Agent grant is created until the person reviews it.',inputSchema:{...schema({preset_id:{type:'string',maxLength:100},name:{type:'string',maxLength:100},url:{type:'string',maxLength:2000},auth_type:{type:'string',enum:['none','bearer','oauth']}})}},
 {name:'tormie_connection_status',description:'Inspect the actual status of an owned setup request. Pending review or connection readiness does not mean tools are granted.',inputSchema:{...schema({id:{type:'string',format:'uuid'}}),required:['id']}}
];
export const connectionManagementNames=new Set(connectionManagementDefinitions.map(tool=>tool.name));
